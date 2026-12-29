#!/usr/bin/env python3
"""Fixed-operation, systemd socket-activated MetaDrive broker.

No shell or caller-selected paths. This process executes as root only for the
lifetime of a single Unix socket connection. The API remains NoNewPrivileges=yes.
"""
import fcntl
import json
import subprocess
import sys
import re
import os
import time

ALLOWED = {"status", "logs", "restart", "activate_release", "deploy_latest", "deploy_status", "mail_diagnostic", "mailbox_list", "mailbox_add", "mailbox_reset", "mailbox_delete", "sender_approve", "sender_release", "mailbox_scan",
           "mailbox_quota", "mailbox_suspend", "mailbox_resume", "alias_add", "alias_delete", "forward_set", "forward_clear",
           "domain_dkim", "domain_dkim_create"}
SERVICES = {"api", "worker"}
MAX_INPUT = 4096
# The owner's rule: only these domains have unlimited senders; every other domain has at most two.
UNLIMITED_SENDER_DOMAINS = {"unesolutions.co.uk"}
MAX_SENDERS_PER_DOMAIN = 2

class SenderLimit(Exception):
    pass

def run(argv, timeout=12):
    p = subprocess.run(argv, capture_output=True, text=True, timeout=timeout, check=False,
                       env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8"})
    if p.returncode:
        raise RuntimeError("Operation failed (exit code %d)" % p.returncode)
    return p.stdout[:200000]

def sender_address(req, service, release):
    if service != "api" or release is not None or req.get("password") is not None:
        raise ValueError("Invalid sender operation")
    address = req.get("address")
    if not isinstance(address, str) or len(address) > 254 or not re.fullmatch(r"[a-z0-9][a-z0-9._+-]{0,62}@[a-z0-9][a-z0-9.-]{0,251}", address):
        raise ValueError("Invalid sender address")
    return address

class OciEmail:
    """Root-controlled fixed OCI identity; never accepts tenant OCI args or credentials.

    All calls share one deadline, below the API and nginx timeouts.
    """
    def __init__(self, budget):
        self.deadline = time.monotonic() + budget
        self.compartment = os.environ.get("METADRIVE_OCI_MAIL_COMPARTMENT_OCID", "")
        if not re.fullmatch(r"ocid1\.compartment\.oc1\.\.[a-z0-9]+|ocid1\.tenancy\.oc1\.\.[a-z0-9]+", self.compartment):
            raise RuntimeError("OCI sender compartment not configured")

    def call(self, *args):
        remaining = self.deadline - time.monotonic()
        if remaining <= 0:
            raise RuntimeError("OCI time budget exhausted")
        return subprocess.run(["/usr/local/bin/oci", "email", *args,
            "--auth", "instance_principal", "--region", "uk-london-1"],
            capture_output=True, text=True, timeout=remaining, check=False,
            env={"PATH": "/usr/local/bin:/usr/bin:/bin", "LANG": "C.UTF-8"})

    def items(self, *args):
        result = self.call(*args)
        if result.returncode:
            raise RuntimeError("OCI email lookup failed")
        # The CLI prints nothing at all for an empty list.
        data = json.loads(result.stdout).get("data", []) if result.stdout.strip() else []
        return data.get("items", []) if isinstance(data, dict) else data

    def senders(self, address):
        found = self.items("sender", "list", "--compartment-id", self.compartment,
                           "--email-address", address, "--all")
        return [x for x in found if x.get("email-address") == address]

    def domain_senders(self, domain):
        found = self.items("sender", "list", "--compartment-id", self.compartment, "--domain", domain, "--all")
        return {x["email-address"] for x in found if x.get("email-address", "").endswith("@" + domain)
                and x.get("lifecycle-state") not in {"DELETING", "DELETED"}}

    def create(self, address):
        result = self.call("sender", "create", "--compartment-id", self.compartment,
                           "--email-address", address, "--wait-for-state", "ACTIVE")
        # A duplicate (HTTP 409) is idempotent. Other errors always fail closed.
        return result.returncode == 0 or ("409" in result.stderr and "Conflict" in result.stderr)

    def dkim_active(self, domain):
        domains = self.items("domain", "list", "--compartment-id", self.compartment, "--name", domain, "--all")
        return any(self.items("dkim", "list", "--email-domain-id", d["id"], "--lifecycle-state", "ACTIVE", "--all")
                   for d in domains if d.get("name") == domain and d.get("lifecycle-state") == "ACTIVE")

def approve_sender(address):
    """Unlimited domains: one '@domain' approval covers every address, once DKIM is active.

    Every other domain: single addresses only, at most MAX_SENDERS_PER_DOMAIN.
    """
    oci = OciEmail(50)
    domain = address.split("@", 1)[1]
    if domain in UNLIMITED_SENDER_DOMAINS:
        try:
            if any(x.get("lifecycle-state") == "ACTIVE" for x in oci.senders("@" + domain)):
                return "APPROVED"
            if oci.dkim_active(domain) and oci.create("@" + domain):
                return "APPROVED"
        except (RuntimeError, ValueError, KeyError):
            pass  # e.g. no permission to read email domains
        if not oci.create(address):
            raise RuntimeError("OCI approved sender creation failed")
        return "APPROVED"
    # One at a time, so two requests together cannot both take the last place.
    # The service may not write files (ProtectSystem=strict): this program itself is the lock.
    with open(__file__, "rb") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        used = oci.domain_senders(domain)
        if address in used:
            return "APPROVED"
        if len(used) >= MAX_SENDERS_PER_DOMAIN:
            raise SenderLimit()
        if not oci.create(address):
            raise RuntimeError("OCI approved sender creation failed")
    return "APPROVED"

def release_sender(address):
    """Free the OCI slot of one deleted mailbox. Never touches '@domain' approvals."""
    oci = OciEmail(25)
    for sender in oci.senders(address):
        if sender.get("lifecycle-state") in {"DELETING", "DELETED"}:
            continue
        if oci.call("sender", "delete", "--sender-id", sender["id"], "--force").returncode:
            raise RuntimeError("OCI approved sender removal failed")
    return "RELEASED"

MAIL_SETUP = ["/usr/bin/docker", "exec", "-i", "metadrive-docker-mailserver", "setup"]
# Fixed scripts: the addresses arrive as positional arguments, never as script text.
# A filter somebody wrote by hand is left alone.
FORWARD = r"""set -eu
home="/var/mail/${1#*@}/${1%@*}/home"; file="$home/.dovecot.sieve"; mark='# MetaDrive mail admin: forward a copy'
if [ -e "$file" ] && [ "$(head -n 1 "$file")" != "$mark" ]; then exit 3; fi
if [ -z "$2" ]; then rm -f "$file" "$home/.dovecot.svbin"; exit 0; fi
mkdir -p "$home"
printf '%s\nrequire ["copy"];\nredirect :copy "%s";\n' "$mark" "$2" > "$file.new"
chown --reference="/var/mail/${1#*@}/${1%@*}" "$home" "$file.new"
mv "$file.new" "$file"
"""

def mail_address(value):
    if not isinstance(value, str) or len(value) > 254 or not re.fullmatch(r"[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", value):
        raise ValueError("Invalid mailbox")
    return value

def mail_setup(*args):
    result = subprocess.run([*MAIL_SETUP, *args], input="", capture_output=True, text=True, timeout=17, check=False,
                            env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8"})
    if result.returncode:
        raise RuntimeError("Mail operation failed")

# The mail server's own "restrict" command matches part of an address (one@x also hits someone@x),
# so whole lines are compared here. That command is still used once, to switch the list on.
RESTRICT = r"""set -eu
for way in send receive; do
  file="/tmp/docker-mailserver/postfix-$way-access.cf"
  if ! grep -q "postfix-$way-access.cf" /etc/postfix/main.cf; then
    setup email restrict add "$way" setup@metadrive.invalid >/dev/null
    setup email restrict del "$way" setup@metadrive.invalid >/dev/null
  fi
  touch "$file"
  rest="$(awk -v who="$1" '$1 != who' "$file")"
  { if [ -n "$rest" ]; then printf '%s\n' "$rest"; fi
    if [ "$2" = block ]; then printf '%s \t\t REJECT\n' "$1"; fi; } > "$file.new"
  cat "$file.new" > "$file"; rm -f "$file.new"
done
"""

def mail_script(script, *args):
    result = subprocess.run(["/usr/bin/docker", "exec", "-i", "metadrive-docker-mailserver", "/bin/bash", "-c", script, "script", *args],
                            input="", capture_output=True, text=True, timeout=17, check=False,
                            env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8"})
    if result.returncode:
        raise RuntimeError("Mail operation failed")

def mailbox_settings(req, service, release):
    if service != "api" or release is not None or req.get("password") is not None:
        raise ValueError("Invalid mail operation")
    action, address = req["action"], mail_address(req.get("address"))
    target, quota = req.get("target"), req.get("quota")
    if (target is not None) != (action in {"alias_add", "alias_delete", "forward_set"}) or (quota is not None) != (action == "mailbox_quota"):
        raise ValueError("Invalid mail operation")
    if action == "mailbox_quota":
        if type(quota) is not int or not 0 <= quota <= 1048576:
            raise ValueError("Invalid mailbox size")
        mail_setup("quota", "set", address, "%dM" % quota if quota else "0")
    elif action in {"mailbox_suspend", "mailbox_resume"}:
        mail_script(RESTRICT, address, "block" if action == "mailbox_suspend" else "allow")
    elif action in {"alias_add", "alias_delete"}:
        # address is the extra address, target the mailbox its mail goes to.
        mail_setup("alias", "add" if action == "alias_add" else "del", address, mail_address(target))
    else:
        mail_script(FORWARD, address, mail_address(target) if target is not None else "")
    return "OK"

def domain_dkim(req, service, release):
    """The DKIM DNS record of one mail domain at the delivery service, as JSON; {} when there is none."""
    domain = req.get("address")
    if service != "api" or release is not None or req.get("password") is not None or not isinstance(domain, str):
        raise ValueError("Invalid domain operation")
    mail_address("a@" + domain)
    oci, create = OciEmail(50), req["action"] == "domain_dkim_create"
    live = lambda rows: [x for x in rows if x.get("lifecycle-state") not in {"DELETING", "DELETED", "FAILED"}]
    find = lambda: next((x["id"] for x in live(oci.items("domain", "list", "--compartment-id", oci.compartment, "--name", domain, "--all"))
                         if x.get("name") == domain), None)
    domain_id = find()
    if domain_id is None:
        if not create:
            return "{}"
        if oci.call("domain", "create", "--compartment-id", oci.compartment, "--name", domain, "--wait-for-state", "ACTIVE").returncode:
            raise RuntimeError("OCI email domain creation failed")
        domain_id = find()
    keys = lambda: live(oci.items("dkim", "list", "--email-domain-id", domain_id, "--all"))
    found = keys()
    if not found and create:
        if oci.call("dkim", "create", "--email-domain-id", domain_id, "--name", "metadrive-" + time.strftime("%Y%m%d")).returncode:
            raise RuntimeError("OCI DKIM creation failed")
        found = keys()
    if not found:
        return "{}"
    key = next((x for x in found if x.get("lifecycle-state") == "ACTIVE"), found[0])
    result = oci.call("dkim", "get", "--dkim-id", key["id"])
    if result.returncode:
        raise RuntimeError("OCI DKIM lookup failed")
    data = json.loads(result.stdout).get("data", {})
    return json.dumps({"name": data.get("dns-subdomain-name") or "", "value": data.get("cname-record-value") or "",
                       "active": data.get("lifecycle-state") == "ACTIVE"})

def main():
    line = sys.stdin.buffer.readline(MAX_INPUT + 1)
    if len(line) > MAX_INPUT or not line.endswith(b"\n"):
        raise ValueError("Invalid request length")
    req = json.loads(line)
    if not isinstance(req, dict) or set(req) - {"action", "service", "release", "address", "password", "offset", "target", "quota"}:
        raise ValueError("Invalid request")
    action, service, release = req.get("action"), req.get("service", "api"), req.get("release")
    if action not in ALLOWED or service not in SERVICES:
        raise ValueError("Unsupported operation")
    settings = {"mailbox_quota", "mailbox_suspend", "mailbox_resume", "alias_add", "alias_delete", "forward_set", "forward_clear"}
    if action not in settings and (req.get("target") is not None or req.get("quota") is not None):
        raise ValueError("Invalid request")
    if action in settings:
        output = mailbox_settings(req, service, release)
    elif action in {"domain_dkim", "domain_dkim_create"}:
        output = domain_dkim(req, service, release)
    elif action == "mailbox_scan":
        if service != "worker" or release is not None or req.get("password") is not None:
            raise ValueError("Invalid mailbox scan")
        address, offset = req.get("address"), req.get("offset", 0)
        if not isinstance(address, str) or len(address) > 254 or not re.fullmatch(r"[a-z0-9][a-z0-9._+-]{0,62}@[a-z0-9][a-z0-9.-]{0,251}", address):
            raise ValueError("Invalid mailbox")
        if type(offset) is not int or not 0 <= offset <= 20000:
            raise ValueError("Invalid scan offset")
        output = run(["/usr/bin/python3", "-I", "/usr/local/libexec/metadrive-maildir-reader.py",
                      address, str(offset)], timeout=48)
    elif action == "sender_approve":
        output = approve_sender(sender_address(req, service, release))
    elif action == "sender_release":
        output = release_sender(sender_address(req, service, release))
    elif action in {"mailbox_list", "mailbox_add", "mailbox_reset", "mailbox_delete"}:
        if service != "api" or release is not None:
            raise ValueError("Invalid mail operation")
        address, password = req.get("address"), req.get("password")
        if action != "mailbox_list":
            if not isinstance(address, str) or len(address) > 254 or not re.fullmatch(r"[a-z0-9][a-z0-9._+-]{0,62}@[a-z0-9][a-z0-9.-]{0,251}", address):
                raise ValueError("Invalid mailbox")
        elif address is not None:
            raise ValueError("Unexpected mailbox")
        if action in {"mailbox_add", "mailbox_reset"}:
            if not isinstance(password, str) or not 12 <= len(password) <= 256 or any(c in password for c in "\r\n\0"):
                raise ValueError("Invalid password")
        elif password is not None:
            raise ValueError("Unexpected password")
        argv = ["/usr/bin/docker", "exec", "-i", "metadrive-docker-mailserver", "setup", "email"]
        if action == "mailbox_list":
            argv += ["list"]
        elif action == "mailbox_add":
            argv += ["add", address]
        elif action == "mailbox_reset":
            argv += ["update", address]
        else:
            argv += ["del", "-y", address]
        # Never pass mailbox passwords as process arguments or environment variables.
        response = subprocess.run(argv,
            input=(password + "\n" + password + "\n") if password is not None else "",
            capture_output=True, text=True, timeout=17, check=False,
            env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8"})
        if response.returncode:
            raise RuntimeError("Mail operation failed")
        output = response.stdout[:100000] if action == "mailbox_list" else "OK"
    elif action == "mail_diagnostic":
        if release is not None:
            raise ValueError("Unexpected release")
        # Never reveal container environment, mounts, logs or mailbox content.
        output = ("=== listeners ===\n" +
                  run(["/usr/bin/ss", "-lnt"]) +
                  "\n=== containers ===\n" +
                  run(["/usr/bin/docker", "ps", "--format", "{{.Names}} {{.Status}} {{.Ports}}"]))
    else:
        if (action in {"activate_release", "deploy_latest"}) != (release is not None):
            raise ValueError("Invalid release")
        if release is not None:
            if not isinstance(release, str) or len(release) != 40 or any(c not in "0123456789abcdef" for c in release) or service != "api":
                raise ValueError("Invalid release")
        output = run(["/usr/local/sbin/metadrive-mcp-operations", action, service] + ([release] if release else []))
    sys.stdout.write(json.dumps({"output": output}) + "\n")
    sys.stdout.flush()

if __name__ == "__main__":
    try:
        main()
    except SenderLimit:
        sys.stdout.write('{"error":"SENDER_LIMIT"}\n')
        sys.stdout.flush()
        sys.exit(1)
    except Exception:
        # Fail closed; no sensitive subprocess stderr leaks to caller.
        sys.stdout.write('{"error":"Broker operation failed"}\n')
        sys.stdout.flush()
        sys.exit(1)
