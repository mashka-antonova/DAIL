"""Device authentication over a synthetic stdio pipe only. No account or model access."""

import sqlite3
import time
import unittest
from contextlib import closing, contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from server.codex import transport as cli
from tests.local_server import local_server
from tests.test_codex import FakeControl, FakePipe


class DevicePeer(FakePipe):
    def __init__(self):
        super().__init__("login")
        self.challenge = {
            "type": "chatgptDeviceCode",
            "loginId": "attempt-one",
            "userCode": "TEST-1234",
            "verificationUrl": "https://auth.openai.com/codex/device",
        }
        self.cancelled = None

    def send(self, message):
        method = message["method"]
        if method == "account/login/start":
            assert message["params"] == {"type": "chatgptDeviceCode"}
            self.calls.append(method)
            self.queue.append({"id": message["id"], "result": self.challenge.copy()})
        elif method == "account/login/cancel":
            self.calls.append(method)
            self.cancelled = message["params"]
        else:
            super().send(message)
            if method == "config/read":
                self.queue[-1]["result"]["config"]["forced_login_method"] = None

    def complete(self, login_id="attempt-one", error=None):
        self.queue.append(
            {
                "method": "account/login/completed",
                "params": {"loginId": login_id, "success": error is None, "error": error},
            }
        )


class DeviceLogin(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.peer = DevicePeer()

        @contextmanager
        def fake_pipe(control, *, login_only):
            assert login_only
            self.control = control
            yield self.peer, self.root

        self.enterContext(patch.object(cli, "check_cli", return_value=(None, "codex-cli 1")))
        self.enterContext(patch.object(cli, "isolated_pipe", side_effect=fake_pipe))
        self.invoke = self.enterContext(patch.object(cli, "invoke", side_effect=AssertionError))
        self.client = self.enterContext(local_server(self.root))

    def tearDown(self):
        self.invoke.assert_not_called()
        self.assertLessEqual(
            set(self.peer.calls),
            {
                "initialize",
                "initialized",
                "config/read",
                "modelProvider/list",
                "account/read",
                "account/login/start",
                "account/login/cancel",
            },
        )

    def post(self, operation, body, status=200):
        return self.client.request("POST", "/assistant/device/" + operation, body, status=status)

    def start(self):
        self.client.request("POST", "/assistant", {"enabled": True})
        self.attempt = self.post("start", {"confirm": True})
        self.assertEqual(list(self.attempt), ["id"])
        self.assertRegex(self.attempt["id"], "^[0-9a-f]{32}$")

    def wait(self, state):
        for _ in range(250):
            status = self.post("status", self.attempt)
            if status["state"] == state:
                return status
            if status["state"] not in ("checking", "waiting"):
                break
            time.sleep(0.01)
        self.fail(f"Expected {state}, got {status}")

    def test_explicit_and_private(self):
        self.post("start", {"confirm": True}, 409)
        for body in ({}, {"confirm": False}, {"confirm": 1}, {"confirm": True, "apiKey": "ignore"}):
            self.post("start", body, 422)
        self.assertFalse(self.peer.calls)
        self.start()
        self.assertEqual(self.wait("waiting"), {"state": "waiting", "code": "TEST-1234"})
        self.post("status", {"id": "0" * 32}, 404)
        self.post("cancel", {"id": "0" * 32}, 404)
        self.post("start", {"confirm": True}, 409)
        self.peer.mode = "ok"
        self.peer.complete()
        self.assertEqual(self.wait("signed_in"), {"state": "signed_in"})
        self.assertEqual(self.peer.calls.count("account/read"), 2)
        self.assertIsNone(self.peer.cancelled)
        with closing(sqlite3.connect(self.root / "projects.sqlite3")) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM assistant_runs").fetchone()[0], 0)
            self.assertNotIn("TEST-1234", "".join(db.iterdump()))

    def test_existing_account_preserved(self):
        self.peer.mode = "ok"
        self.start()
        self.assertEqual(self.wait("existing"), {"state": "existing"})
        self.peer.mode = "api"
        self.start()
        self.assertEqual(self.wait("error"), {"state": "error", "error": "auth"})
        self.assertNotIn("account/login/start", self.peer.calls)

    def test_cancel_or_disable_erases_code_and_releases_worker(self):
        for disable in (False, True):
            self.peer = DevicePeer()
            self.start()
            self.wait("waiting")
            if disable:
                self.client.request("POST", "/assistant", {"enabled": False})
            else:
                self.assertEqual(self.post("cancel", self.attempt), {"state": "cancelled"})
            self.assertEqual(self.wait("cancelled"), {"state": "cancelled"})
            for _ in range(250):
                if not self.client.request("GET", "/assistant")["busy"]:
                    break
                time.sleep(0.01)
            self.assertEqual(self.peer.cancelled, {"loginId": "attempt-one"})

    def test_expiry_erases_code_and_cancels(self):
        self.start()
        self.wait("waiting")
        self.control.start -= self.control.timeout + 1
        self.assertEqual(self.wait("error"), {"state": "error", "error": "timeout"})
        self.assertEqual(self.peer.cancelled, {"loginId": "attempt-one"})

    def test_malicious_challenge_never_published(self):
        self.peer.challenge["verificationUrl"] = "https://auth.openai.com.example.com/codex/device"
        self.start()
        self.assertEqual(self.wait("error"), {"state": "error", "error": "device"})
        self.assertEqual(self.peer.cancelled, {"loginId": "attempt-one"})

    def test_incoming_credentials_request_is_denied(self):
        self.start()
        self.wait("waiting")
        self.peer.queue.append({"id": 40, "method": "account/chatgptAuthTokens/refresh"})
        self.assertEqual(self.wait("error"), {"state": "error", "error": "device"})
        self.assertEqual(self.peer.cancelled, {"loginId": "attempt-one"})

    def test_requires_matching_completion_and_verified_chatgpt(self):
        for mode, login_id, error, expected in (
            ("ok", "other", None, "device"),
            ("ok", "attempt-one", "raw secret", "device"),
            ("api", "attempt-one", None, "auth"),
        ):
            self.peer = DevicePeer()
            self.start()
            self.wait("waiting")
            self.peer.mode = mode
            self.peer.complete(login_id, error)
            self.assertEqual(self.wait("error"), {"state": "error", "error": expected})

    def test_model_sessions_still_require_chatgpt(self):
        args = ("codex", str(self.root), self.root / "config.toml")
        self.assertNotIn("--forced-login-method", cli.server_args(*args, login_only=True))
        self.assertIn("--forced-login-method", cli.server_args(*args))
        with self.assertRaises(cli.Unavailable):
            cli.Session(self.peer, self.root, FakeControl()).initialize()
