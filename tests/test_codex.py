"""Synthetic stdio transcript only. No test in this module launches Codex."""

import json
import os
import threading
import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from server.assistant.control import Control
from server.assistant.reply import SCHEMA, sample, validate_reply
from server.codex import transport as cli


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
            # Keep this wire fixture independent of the options sent by DAIL.
            features = dict.fromkeys(
                [
                    "hooks",
                    "shell_tool",
                    "shell_snapshot",
                    "view_image",
                    "apps",
                    "plugins",
                    "multi_agent",
                    "memories",
                    "remote_control",
                    "remote_plugin",
                    "tool_suggest",
                    "chatgpt_account_switching",
                ],
                False,
            )
            features["code_mode"] = {"enabled": False}
            reply = {
                "config": {
                    "features": features,
                    "notify": ["synthetic"] if mode == "notify_command" else [],
                    "mcp_servers": {"test": {"enabled": mode == "mcp"}},
                    "developer_instructions": "external" if mode == "prompt" else None,
                    "forced_login_method": "chatgpt",
                    "web_search": "disabled",
                    "sandbox_mode": "read-only",
                    "chatgpt_base_url": "https://chatgpt.com/backend-api",
                    "model_provider": "custom" if mode == "provider" else "openai",
                }
            }
            if mode == "mcp_unknown":
                del reply["config"]["mcp_servers"]
        if m == "model/list":
            reply = {
                "data": []
                if mode == "unsupported"
                else [
                    {
                        "model": "gpt-6.2-sol",
                        "supportedReasoningEfforts": [
                            {"reasoningEffort": "high" if mode == "no_medium" else "medium"}
                        ],
                    }
                ]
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
                and body["baseInstructions"].strip()
                and body["developerInstructions"].strip()
            )
            reply = {
                "model": "other" if mode == "switched" else body["model"],
                "modelProvider": "openai",
                "thread": {"id": "t", "ephemeral": True, "modelProvider": "openai"},
                "isolatedDynamicTools": mode != "isolation",
                "sandbox": {"type": "readOnly", "networkAccess": mode == "network"},
                "approvalPolicy": "never",
                "cwd": body["cwd"],
                "instructionSources": ["external"] if mode == "guide" else [],
            }
            if mode == "missing_network":
                del reply["sandbox"]["networkAccess"]
            if mode == "missing_sources":
                del reply["instructionSources"]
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
                reply["rateLimitsByLimitId"] = {"gpt-6.2-sol": {"primary": {"usedPercent": 100}}}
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
    def test_isolation_overrides_only_apply_to_child(self):
        with TemporaryDirectory() as folder:
            config = Path(folder) / "config.toml"
            original = (
                'notify = ["local-notifier"]\n'
                '[mcp_servers.first-tool]\ncommand="local-command"\n'
                '[mcp_servers.second_2]\nenabled=false\ncommand="other-command"\n'
            )
            config.write_text(original, encoding="utf-8")
            args = cli.server_args("codex", folder, config)
            self.assertEqual(config.read_text(encoding="utf-8"), original)
            self.assertIn("notify=[]", args)
            self.assertIn("mcp_servers.first-tool.enabled=false", args)
            self.assertIn("mcp_servers.second_2.enabled=false", args)
            self.assertNotIn("local-notifier", repr(args))
            self.assertNotIn("local-command", repr(args))
            self.assertIn("project_doc_max_bytes=0", args)

    def test_invalid_isolation_overrides_are_refused(self):
        with TemporaryDirectory() as folder:
            config = Path(folder) / "config.toml"
            for content in ['[mcp_servers."unsafe.name"]', '[mcp_servers."a=b"]', "[broken"]:
                config.write_text(content, encoding="utf-8")
                with (
                    self.subTest(content=content),
                    self.assertRaisesRegex(cli.Unavailable, "isolation"),
                ):
                    cli.server_args("codex", folder, config)

    def test_config_error_stops_before_account_and_question(self):
        for mode, code in [
            ("mcp", "isolation_mcp"),
            ("mcp_unknown", "isolation_mcp"),
            ("notify_command", "isolation_notify"),
            ("prompt", "isolation_instructions"),
        ]:
            pipe = FakePipe(mode)
            ctrl = FakeControl()
            with self.subTest(mode=mode), self.assertRaisesRegex(cli.Unavailable, code):
                cli.Session(pipe, Path.cwd(), ctrl).run("private", SCHEMA)
            self.assertNotIn("account/read", pipe.calls)
            self.assertEqual(ctrl.info["stage"], "config")
            self.assertFalse(ctrl.sent)
            self.assertFalse(pipe.inputs)

    def test_strict_output_and_one_send(self):
        pipe = FakePipe()
        ctrl = FakeControl()
        result = cli.Session(pipe, Path.cwd(), ctrl).run("question", SCHEMA)
        self.assertEqual(validate_reply(result, sample(), "plan")["kind"], "plan")
        self.assertEqual(len(pipe.inputs), 1)
        self.assertEqual(pipe.inputs[0]["outputSchema"], SCHEMA)
        self.assertEqual(pipe.inputs[0]["effort"], "medium")
        self.assertEqual(ctrl.info["model"], "gpt-6.2-sol")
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
            ("unsupported", "model_unavailable"),
            ("no_medium", "model_unavailable"),
            ("switched", "model_unavailable"),
            ("changed", "account_changed"),
            ("provider", "provider"),
            ("isolation", "isolation"),
            ("network", "isolation"),
            ("missing_network", "isolation"),
            ("guide", "isolation"),
            ("missing_sources", "isolation"),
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
