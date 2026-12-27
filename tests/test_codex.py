"""Synthetic stdio transcript only. No test in this module launches Codex."""

import json
import os
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from server import codex_transport as cli
from server.assistant import Control
from server.assistant_reply import SCHEMA, sample, validate_reply


def step(kind, column=None):
    return {"kind": kind, "columnId": column, "trim": False, "deduplicate": False}


def answer(**changes):
    return json.dumps(
        {
            "kind": "plan",
            "plan": [step("schema"), step("audit")],
            "clarification": "",
            "facts": [],
            "hypotheses": [],
            "limitations": [],
            "checks": [],
            "future": [],
            **changes,
        }
    )


class FakePipe:
    """A fully deterministic peer. Only the server's outbound user message starts a turn."""

    def __init__(self, mode="ok"):
        self.mode = mode
        self.queue = []
        self.calls = []
        self.inputs = []
        self.identifications = 0

    def send(self, message):
        if "method" not in message:
            return
        m = message["method"]
        self.calls.append(m)
        if m == "initialized" or m == "turn/interrupt":
            return
        body = message["params"]
        reply = {}
        mode = self.mode
        if m == "config/read":
            features = {
                k.split("=")[0].split(".")[1]: False
                for k in cli.OPTIONS
                if k.startswith("features.")
            }
            features["code_mode"] = {"enabled": False}
            reply = {
                "config": {
                    "features": features,
                    "forced_login_method": "chatgpt",
                    "web_search": "disabled",
                    "sandbox_mode": "read-only",
                    "chatgpt_base_url": "https://chatgpt.com/backend-api",
                    "model_provider": "custom" if mode == "provider" else "openai",
                }
            }
        if m == "modelProvider/list":
            reply = {
                "defaultProviderId": "openai",
                "data": [
                    {
                        "id": "openai",
                        "settings": {"type": "openai"},
                        "baseUrl": None,
                        "canEdit": False,
                    }
                ],
            }
        if m == "account/read":
            assert body == {"refreshToken": False}
            self.identifications += 1
            reply = {
                "requiresOpenaiAuth": True,
                "userId": "new" if mode == "changed" and self.identifications > 1 else "initial",
                "account": None
                if mode == "login"
                else {"type": "apiKey" if mode == "api" else "chatgpt", "planType": "plus"},
            }
        if m == "thread/start":
            assert (
                body["isolatedDynamicTools"]
                and body["ephemeral"]
                and body["dynamicTools"] == []
                and body["environments"] == []
            )
            reply = {
                "model": "standard",
                "modelProvider": "openai",
                "thread": {"id": "t", "ephemeral": True, "modelProvider": "openai"},
                "isolatedDynamicTools": mode != "isolation",
                "sandbox": {"type": "readOnly"},
                "approvalPolicy": "never",
                "cwd": body["cwd"],
                "instructionSources": [],
            }
        if m == "account/rateLimits/read":
            reply = {
                "ordinaryUsageAllowed": None if mode == "unknown" else True,
                "rateLimits": {
                    "primary": {"usedPercent": 45},
                    "secondary": {"usedPercent": 100 if mode == "empty" else 7},
                },
            }
            if mode == "no_window":
                reply["rateLimits"] = {}
            if mode == "model":
                reply["rateLimitsByLimitId"] = {"standard": {"primary": {"usedPercent": 100}}}
        if m == "turn/start":
            self.inputs.append(body)
            reply = {"turn": {"id": "u"}}
        self.queue.append({"id": message["id"], "result": reply})
        if m != "turn/start":
            return

        def event(method, **params):
            self.queue.append(
                {"method": method, "params": {"threadId": "t", "turnId": "u", **params}}
            )

        if mode == "wait":
            return
        if mode == "notify":
            event("account/updated", authMode="apikey")
        if mode == "quota_event":
            event("account/rateLimits/updated", rateLimits={"primary": {"usedPercent": 100}})
        if mode == "tool":
            self.queue.append({"id": 30, "method": "item/fileChange/requestApproval", "params": {}})
        if mode == "command":
            event("item/started", item={"type": "commandExecution"})
        event("thread/tokenUsage/updated", tokenUsage={"total": {"totalTokens": 123}})
        event(
            "item/completed",
            threadId="other" if mode == "foreign" else "t",
            item={"type": "agentMessage", "text": answer()},
        )
        event(
            "turn/completed",
            turn={"id": "u", "status": "failed" if mode == "failed" else "completed"},
        )

    def read(self):
        if self.queue:
            return self.queue.pop(0)
        time.sleep(0.005)


class FakeControl(Control):
    def __init__(self):
        super().__init__(None, None, None, None)

    def sending(self):
        self.sent = True


class Protocol(unittest.TestCase):
    def test_strict_output_and_one_send(self):
        pipe = FakePipe()
        ctrl = FakeControl()
        result = cli.Session(pipe, Path.cwd(), ctrl).run("question", SCHEMA)
        self.assertEqual(validate_reply(result, sample(), "plan")["kind"], "plan")
        self.assertEqual(len(pipe.inputs), 1)
        self.assertEqual(pipe.inputs[0]["outputSchema"], SCHEMA)
        self.assertEqual(ctrl.info["tokens"], 123)
        self.assertEqual(ctrl.info["windows"][0]["remaining"], 55)
        self.assertNotIn("turn/interrupt", pipe.calls)

    def test_preflight_guards_no_turn(self):
        for mode, expected in [
            ("login", "login"),
            ("api", "auth"),
            ("unknown", "quota_unknown"),
            ("no_window", "quota_unknown"),
            ("empty", "quota_empty"),
            ("model", "quota_empty"),
            ("changed", "account_changed"),
            ("provider", "provider"),
            ("isolation", "isolation"),
        ]:
            with self.subTest(mode=mode):
                pipe = FakePipe(mode)
                with self.assertRaisesRegex(cli.Unavailable, expected):
                    cli.Session(pipe, Path.cwd(), FakeControl()).run("private", SCHEMA)
                self.assertEqual(pipe.inputs, [])

    def test_event_guards_interrupt(self):
        for mode in ("foreign", "notify", "tool", "command", "failed", "quota_event"):
            with self.subTest(mode=mode):
                pipe = FakePipe(mode)
                with self.assertRaises(cli.Unavailable):
                    cli.Session(pipe, Path.cwd(), FakeControl()).run("private", SCHEMA)
                self.assertIn("turn/interrupt", pipe.calls)
                self.assertEqual(len(pipe.inputs), 1)

    def test_timeout_and_cancel_never_retry(self):
        for reason in ("timeout", "stopped"):
            control = FakeControl()
            pipe = FakePipe("wait")

            def interrupt(reason=reason, control=control):
                if reason == "timeout":
                    control.start -= 61
                else:
                    control.stop.set()

            t = threading.Timer(0.05, interrupt)
            t.start()
            with self.assertRaisesRegex(cli.Unavailable, reason):
                cli.Session(pipe, Path.cwd(), control).run("x", SCHEMA)
            t.join()
            self.assertEqual(pipe.calls[-1], "turn/interrupt")
            self.assertEqual(len(pipe.inputs), 1)

    def test_model_cannot_write_or_supply_numbers(self):
        for line in [
            "Пять процентов",
            "Ноль пропусков",
            "Over twenty customers",
            "Отсутствует column_10",
        ]:
            with self.assertRaises(cli.Unavailable):
                validate_reply(answer(limitations=[line]), sample(), "plan")
        for text in [
            "{",
            "[]",
            answer(extra=True),
            answer(plan=[step("apply")]),
            answer(plan=[step("counts", "column_99")]),
            answer(facts=["unknown"]),
            answer(hypotheses=["Есть 9 пропусков"]),
            answer(limitations=["column_99"]),
            answer(facts=[{"id": "f1", "value": 35}]),
            answer(plan=[step("counts", "column_01")]),
            answer(kind="clarification", clarification="Уточни метод"),
        ]:
            with self.subTest(body=text), self.assertRaises(cli.Unavailable):
                validate_reply(text, sample(), "plan")
        projection = {**sample(), "facts": [{"id": "f1", "metric": "rows", "value": 50}]}
        result = validate_reply(
            answer(kind="explanation", plan=[], facts=["f1"]), projection, "explain"
        )
        self.assertEqual(result["facts"], projection["facts"])

    def test_clean_environment_and_no_path_fallback(self):
        with patch.dict(
            os.environ,
            {
                "OPENAI_API_KEY": "fake",
                "CODEX_API_KEY": "fake",
                "HTTP_PROXY": "fake",
                "CODEX_HOME": "fake",
                "OPENAI_BASE_URL": "fake",
            },
        ):
            self.assertTrue(
                set(cli.environment()).isdisjoint(
                    {
                        "OPENAI_API_KEY",
                        "CODEX_API_KEY",
                        "HTTP_PROXY",
                        "CODEX_HOME",
                        "OPENAI_BASE_URL",
                        "PATH",
                    }
                )
            )
        with (
            patch.object(cli, "packaged", return_value=[]),
            self.assertRaisesRegex(cli.Unavailable, "cli_missing"),
        ):
            cli.executable()
