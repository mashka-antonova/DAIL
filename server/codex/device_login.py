"""Explicit ChatGPT device login. No model turns, stored DAIL credentials or URLs with codes."""

import re
import threading
import time
from contextlib import suppress

from fastapi import APIRouter
from pydantic import Field

from server.codex import transport as cli
from server.codex.policy import Unavailable, require
from server.core.contracts import Strict
from server.core.errors import Problem
from server.core.identifiers import new_id


class Start(Strict):
    confirm: bool


class Attempt(Strict):
    id: str = Field(pattern=r"^[a-f0-9]{32}$")


class DeviceSession(cli.Session):
    """A sign-in has no workspace, thread or tool lifecycle."""

    def rpc(self, method, **args):
        require(
            method in {"initialize", "config/read", "modelProvider/list", "account/read"}
            or (method == "account/login/start" and args == {"type": "chatgptDeviceCode"}),
            "forbidden",
        )
        return super().rpc(method, **args)

    def receive(self):
        self.control.check()
        msg = self.pipe.read()
        if not msg or not msg.get("method"):
            return msg
        require("id" not in msg, "forbidden")
        method, params = msg["method"], msg.get("params", {})
        if method == "account/login/completed":
            require(self.login_id and params.get("loginId") == self.login_id, "protocol")
            require(params.get("success") is True and not params.get("error"), "device")
            self.completed = True
        elif method == "account/updated":
            require(params.get("authMode") in (None, "chatgpt"), "auth")
        elif method.startswith(("hook/", "execCommand/", "fileChange/", "mcpTool/", "tool/")):
            raise Unavailable("forbidden")

    def sign_in(self):
        self.login_id = None
        self.completed = False
        self.initialize(login_only=True)
        existing = self.rpc("account/read", refreshToken=False)
        require(existing.get("requiresOpenaiAuth") is True, "provider")
        if existing.get("account") is not None:
            cli.account_identity(existing)
            return "existing"
        try:
            challenge = self.rpc("account/login/start", type="chatgptDeviceCode")
            login_id = challenge.get("loginId")
            require(isinstance(login_id, str) and 0 < len(login_id) <= 128, "protocol")
            self.login_id = login_id
            require(
                challenge.get("type") == "chatgptDeviceCode"
                and challenge.get("verificationUrl")
                in {
                    "https://auth.openai.com/codex/device",
                    "https://auth.openai.com/codex/device/",
                }
                and re.fullmatch(
                    r"[A-Za-z0-9]{3,8}-?[A-Za-z0-9]{3,8}", challenge.get("userCode", "")
                ),
                "protocol",
            )
            self.control.waiting(challenge["userCode"])
            del challenge
            while not self.completed:
                require(self.receive() is None, "protocol")
            # A success event alone doesn't establish the account's type.
            cli.account_identity(self.rpc("account/read", refreshToken=False))
            return "signed_in"
        finally:
            # rpc() checks cancellation before sending. Send cancellation directly
            # while stdio is still open, even on timeout or application shutdown.
            if self.login_id and not self.completed:
                with suppress(OSError):
                    self.pipe.send(
                        {
                            "id": self.seq + 1,
                            "method": "account/login/cancel",
                            "params": {"loginId": self.login_id},
                        }
                    )


class Login:
    timeout = 300

    def __init__(self, assistant):
        self.assistant = assistant
        self.id = new_id()
        self.start = time.monotonic()
        self.stop = threading.Event()
        self.info = {}
        self.status = {"state": "checking"}

    def remaining(self):
        return self.timeout - (time.monotonic() - self.start)

    def check(self):
        require(not self.stop.is_set(), "stopped")
        require(self.remaining() > 0, "timeout")

    def cancel(self):
        with self.assistant.lock:
            self.stop.set()
            self.status = {"state": "cancelled"}

    def waiting(self, code):
        with self.assistant.lock:
            self.check()
            self.status = {"state": "waiting", "code": code}

    def run(self):
        result = {"state": "error", "error": "device"}
        try:
            with cli.isolated_pipe(self, login_only=True) as (pipe, work):
                state = DeviceSession(pipe, work, self).sign_in()
            result = {"state": state}
        except Unavailable as e:
            # Keep raw CLI and account errors out of the browser and logs.
            if str(e) in {
                "timeout",
                "auth",
                "provider",
                "cli_version",
                "cli_missing",
                "isolation",
                "isolation_config",
                "isolation_notify",
                "isolation_mcp",
                "isolation_instructions",
            }:
                result["error"] = str(e)
        except Exception:  # Never include the transcript in a traceback or HTTP response.
            pass
        finally:
            with self.assistant.lock:
                if not self.stop.is_set():
                    self.status = result
                self.assistant.active = None


def router(assistant):
    routes = APIRouter(prefix="/api/v1/assistant/device")
    current = None

    @routes.post("/start")
    def start(body: Start):
        nonlocal current
        if not body.confirm:
            raise Problem("invalid", 422)
        with assistant.lock:
            if not assistant.enabled:
                raise Problem("assistant_off", 409)
            if assistant.active:
                raise Problem("assistant_busy", 409)
            current = Login(assistant)
            assistant.active = current
            assistant.pool.submit(current.run)
            return {"id": current.id}

    def read(body, *, cancel=False):
        with assistant.lock:
            if not current or body.id != current.id:
                raise Problem("not_found", 404)
            if cancel and assistant.active is current:
                current.cancel()
            return dict(current.status)

    @routes.post("/status")
    def status(body: Attempt):
        return read(body)

    @routes.post("/cancel")
    def cancel(body: Attempt):
        return read(body, cancel=True)

    return routes
