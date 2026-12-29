#!/usr/bin/env python3
"""Approved-sender behaviour of the broker, against a fake OCI CLI."""
import importlib.util
import json
import os
import pathlib
import subprocess
import unittest
from unittest import mock

spec = importlib.util.spec_from_file_location(
    "broker", pathlib.Path(__file__).with_name("metadrive-mcp-broker.py"))
broker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(broker)


class FakeOci:
    def __init__(self, senders=(), dkim=(), limit=99, domain_denied=False):
        self.senders, self.dkim, self.limit = list(senders), set(dkim), limit
        self.domain_denied, self.created, self.deleted = domain_denied, [], []

    def __call__(self, argv, **_):
        opt = lambda name: argv[argv.index(name) + 1]
        ok = lambda data: subprocess.CompletedProcess(argv, 0, json.dumps({"data": data}) if data else "", "")
        bad = lambda text: subprocess.CompletedProcess(argv, 1, "", text)
        kind = tuple(argv[2:4])
        if kind == ("sender", "list") and "--domain" in argv:
            return ok([{"id": s, "email-address": s, "lifecycle-state": "ACTIVE"}
                       for s in self.senders if s.endswith("@" + opt("--domain"))])
        if kind == ("sender", "list"):
            return ok([{"id": s, "email-address": s, "lifecycle-state": "ACTIVE"}
                       for s in self.senders if s == opt("--email-address")])
        if kind == ("sender", "create"):
            address = opt("--email-address")
            if address in self.senders:
                return bad('"code": "Conflict", "status": 409')
            if len(self.senders) >= self.limit:
                return bad('"code": "LimitExceeded", "status": 400')
            self.senders.append(address)
            self.created.append(address)
            return ok({"id": address})
        if kind == ("sender", "delete"):
            assert "--force" in argv
            self.senders.remove(opt("--sender-id"))
            self.deleted.append(opt("--sender-id"))
            return ok(None)
        if kind == ("domain", "list"):
            if self.domain_denied:
                return bad("NotAuthorizedOrNotFound")
            return ok({"items": [{"id": opt("--name"), "name": opt("--name"), "lifecycle-state": "ACTIVE"}]})
        if kind == ("dkim", "list"):
            return ok({"items": [{"id": "k"}] if opt("--email-domain-id") in self.dkim else []})
        raise AssertionError(argv)


class Senders(unittest.TestCase):
    def use(self, **kwargs):
        fake = FakeOci(**kwargs)
        for patch in (mock.patch.object(broker.subprocess, "run", fake),
                      mock.patch.dict(os.environ, METADRIVE_OCI_MAIL_COMPARTMENT_OCID="ocid1.tenancy.oc1..abc")):
            patch.start()
            self.addCleanup(patch.stop)
        return fake

    def test_unlimited_domain_uses_one_slot(self):
        fake = self.use(dkim=["unesolutions.co.uk"], limit=1)
        for name in ("one", "two", "three"):
            broker.approve_sender(name + "@unesolutions.co.uk")
        self.assertEqual(fake.created, ["@unesolutions.co.uk"])

    def test_unlimited_domain_without_dkim_or_permission_uses_the_address(self):
        for kwargs in ({}, {"domain_denied": True}):
            fake = self.use(**kwargs)
            broker.approve_sender("one@unesolutions.co.uk")
            self.assertEqual(fake.created, ["one@unesolutions.co.uk"])

    def test_every_other_domain_has_two_senders_even_with_dkim(self):
        fake = self.use(dkim=["a.co.uk"], senders=["x@b.co.uk"])
        for address in ("one@a.co.uk", "two@a.co.uk", "one@a.co.uk"):
            broker.approve_sender(address)
        with self.assertRaises(broker.SenderLimit):
            broker.approve_sender("three@a.co.uk")
        broker.release_sender("one@a.co.uk")
        broker.approve_sender("three@a.co.uk")
        self.assertEqual(fake.created, ["one@a.co.uk", "two@a.co.uk", "three@a.co.uk"])

    def test_account_limit_fails_closed(self):
        self.use(senders=["one@b.com"], limit=1)
        with self.assertRaises(RuntimeError):
            broker.approve_sender("two@a.co.uk")

    def test_release_removes_only_that_address(self):
        fake = self.use(senders=["@a.co.uk", "one@a.co.uk", "two@a.co.uk"])
        broker.release_sender("one@a.co.uk")
        broker.release_sender("gone@a.co.uk")
        self.assertEqual(fake.deleted, ["one@a.co.uk"])

    def test_domain_approval_cannot_be_requested_or_released(self):
        with self.assertRaises(ValueError):
            broker.sender_address({"address": "@a.co.uk"}, "api", None)


class MailboxSettings(unittest.TestCase):
    """Fixed mail server commands; nothing a caller sends becomes a command."""

    def use(self, listed=""):
        calls = []

        def run(argv, **_):
            calls.append(argv)
            return subprocess.CompletedProcess(argv, 0, listed if "list" in argv else "", "")
        patch = mock.patch.object(broker.subprocess, "run", run)
        patch.start()
        self.addCleanup(patch.stop)
        return calls

    def ask(self, action, **more):
        return broker.mailbox_settings({"action": action, "address": "one@a.co.uk", **more}, "api", None)

    def test_size_limit_and_alias(self):
        calls = self.use()
        self.ask("mailbox_quota", quota=2048)
        self.ask("mailbox_quota", quota=0)
        self.ask("alias_add", target="two@a.co.uk")
        self.assertEqual([c[5:] for c in calls], [["quota", "set", "one@a.co.uk", "2048M"], ["quota", "set", "one@a.co.uk", "0"],
                                                  ["alias", "add", "one@a.co.uk", "two@a.co.uk"]])

    def test_suspend_never_touches_look_alike_addresses(self):
        import tempfile
        with tempfile.TemporaryDirectory() as root:
            pathlib.Path(root, "main.cf").write_text("postfix-send-access.cf postfix-receive-access.cf")
            script = broker.RESTRICT.replace("/tmp/docker-mailserver", root).replace("/etc/postfix/main.cf", root + "/main.cf")

            def go(address, mode, *expected):
                subprocess.run(["/bin/bash", "-c", script, "script", address, mode], check=True)
                for way in ("send", "receive"):
                    rows = pathlib.Path(root, "postfix-%s-access.cf" % way).read_text().splitlines()
                    self.assertTrue(all(row.endswith("REJECT") for row in rows))
                    self.assertEqual([row.split()[0] for row in rows], list(expected))
            go("someone@a.co.uk", "block", "someone@a.co.uk")
            go("one@a.co.uk", "block", "someone@a.co.uk", "one@a.co.uk")
            go("one@a.co", "block", "someone@a.co.uk", "one@a.co.uk", "one@a.co")
            go("one@a.co", "block", "someone@a.co.uk", "one@a.co.uk", "one@a.co")
            go("one@a.co", "allow", "someone@a.co.uk", "one@a.co.uk")
            go("one@a.co.uk", "allow", "someone@a.co.uk")
            go("someone@a.co.uk", "allow")

    def test_bad_input_is_refused(self):
        calls = self.use()
        for action, more in (("mailbox_quota", {}), ("mailbox_quota", {"quota": "5"}), ("mailbox_quota", {"quota": True}),
                             ("mailbox_quota", {"quota": -1}), ("alias_add", {}), ("alias_add", {"target": 'x"@a.co.uk'}),
                             ("forward_set", {"target": "a@b"}), ("forward_clear", {"target": "two@a.co.uk"}),
                             ("mailbox_suspend", {"address": "-x@a.co.uk"}), ("mailbox_suspend", {"address": "../x@a.co.uk"})):
            with self.assertRaises(ValueError, msg=(action, more)):
                self.ask(action, **more)
        self.assertEqual(calls, [])

    def test_forward_script_writes_and_removes_only_its_own_filter(self):
        import tempfile
        with tempfile.TemporaryDirectory() as root:
            box = pathlib.Path(root, "a.co.uk", "one")
            box.mkdir(parents=True)
            script = broker.FORWARD.replace("/var/mail/", root + "/")
            go = lambda target: subprocess.run(["/bin/bash", "-c", script, "forward", "one@a.co.uk", target]).returncode
            file = box / "home" / ".dovecot.sieve"
            self.assertEqual(go("two@a.co.uk"), 0)
            self.assertIn('redirect :copy "two@a.co.uk";', file.read_text())
            self.assertEqual((go(""), file.exists()), (0, False))
            file.write_text("keep;\n")
            self.assertEqual((go("two@a.co.uk"), go(""), file.read_text()), (3, 3, "keep;\n"))


if __name__ == "__main__":
    unittest.main()
