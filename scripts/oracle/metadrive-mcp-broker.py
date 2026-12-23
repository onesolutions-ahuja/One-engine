#!/usr/bin/env python3
"""Fixed-operation, systemd socket-activated MetaDrive broker.

No shell or caller-selected paths. This process executes as root only for the
lifetime of a single Unix socket connection. The API remains NoNewPrivileges=yes.
"""
import json
import subprocess
import sys
import re
import os
import time

ALLOWED = {"status", "logs", "restart", "activate_release", "deploy_latest", "deploy_status", "mail_diagnostic", "mailbox_list", "mailbox_add", "mailbox_reset", "mailbox_delete", "sender_approve", "sender_release", "mailbox_scan"}
SERVICES = {"api", "worker"}
MAX_INPUT = 4096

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
    """Prefer one '@domain' approval, which covers every address on that domain.

    OCI only honours it once DKIM is active for the domain; until then approve
    the single address, so domains without DKIM keep working as before.
    """
    oci = OciEmail(50)
    domain = address.split("@", 1)[1]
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

def release_sender(address):
    """Free the OCI slot of one deleted mailbox. Never touches '@domain' approvals."""
    oci = OciEmail(25)
    for sender in oci.senders(address):
        if sender.get("lifecycle-state") in {"DELETING", "DELETED"}:
            continue
        if oci.call("sender", "delete", "--sender-id", sender["id"], "--force").returncode:
            raise RuntimeError("OCI approved sender removal failed")
    return "RELEASED"

def main():
    line = sys.stdin.buffer.readline(MAX_INPUT + 1)
    if len(line) > MAX_INPUT or not line.endswith(b"\n"):
        raise ValueError("Invalid request length")
    req = json.loads(line)
    if not isinstance(req, dict) or set(req) - {"action", "service", "release", "address", "password", "offset"}:
        raise ValueError("Invalid request")
    action, service, release = req.get("action"), req.get("service", "api"), req.get("release")
    if action not in ALLOWED or service not in SERVICES:
        raise ValueError("Unsupported operation")
    if action == "mailbox_scan":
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
    except Exception:
        # Fail closed; no sensitive subprocess stderr leaks to caller.
        sys.stdout.write('{"error":"Broker operation failed"}\n')
        sys.stdout.flush()
        sys.exit(1)
