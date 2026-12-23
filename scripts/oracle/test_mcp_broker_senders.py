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

    def test_domain_approval_uses_no_further_slots(self):
        fake = self.use(senders=["@a.co.uk"], limit=1)
        broker.approve_sender("one@a.co.uk")
        broker.approve_sender("two@a.co.uk")
        self.assertEqual(fake.created, [])

    def test_any_domain_with_dkim_is_approved_once(self):
        fake = self.use(dkim=["a.co.uk", "b.com"])
        for address in ("one@a.co.uk", "two@a.co.uk", "one@b.com"):
            broker.approve_sender(address)
        self.assertEqual(fake.created, ["@a.co.uk", "@b.com"])

    def test_without_dkim_or_permission_falls_back_to_address(self):
        for kwargs in ({}, {"domain_denied": True}):
            fake = self.use(**kwargs)
            broker.approve_sender("one@a.co.uk")
            self.assertEqual(fake.created, ["one@a.co.uk"])

    def test_existing_address_is_idempotent_and_limit_fails_closed(self):
        self.use(senders=["one@a.co.uk"], limit=1)
        broker.approve_sender("one@a.co.uk")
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


if __name__ == "__main__":
    unittest.main()
