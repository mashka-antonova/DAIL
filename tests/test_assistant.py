"""The local HTTP boundary is real. Only Codex pipes are substituted."""

import json
import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from server.codex import transport as codex_transport
from tests.local_server import local_server
from tests.test_codex import FakePipe, answer, step


class AssistantTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.pipes = []
        self.mode = "ok"

        def fake(control, prompt, schema):
            if self.mode == "missing":
                raise codex_transport.Unavailable("cli_missing")
            pipe = FakePipe(self.mode)
            self.pipes.append(pipe)
            control.info["cli"] = "test"
            return codex_transport.Session(pipe, self.root, control).run(prompt, schema)

        stub = patch.object(codex_transport, "invoke", side_effect=fake)
        self.transport = stub.start()
        self.addCleanup(stub.stop)
        inspection = patch.object(codex_transport, "check_cli", return_value=(None, "codex-cli 1"))
        self.inspection = inspection.start()
        self.addCleanup(inspection.stop)
        self.start()
        self.addCleanup(self.close)
        self.v = self.csv()
        self.b = self.v + "/agent-runs"
        self.question = "Как проверить качество данных?"
        self.task = self.post(self.v + "/investigations", {"question": self.question})["id"]
        self.history = self.b + "?task=" + self.task

    def close(self):
        self.server.__exit__(None, None, None)

    def start(self):
        self.server = local_server(self.root / "data")
        self.c = self.server.__enter__()

    def csv(self):
        data = Path("src/data/coupons_demo.csv").read_bytes()
        ids = self.c.confirm(self.c.upload(data), name="Synthetic")
        return "/projects/{projectId}/datasets/{datasetId}/versions/1".format(**ids)

    def post(self, path, body, status=200):
        return self.c.request("POST", path, body, status=status)

    def get(self, path):
        return self.c.request("GET", path)

    def enable(self):
        self.post("/assistant", {"enabled": True})

    def preview(self, q=None):
        body = {"purpose": "plan", "context": {"taskId": self.task, "question": q or self.question}}
        info = self.post(self.v + "/agent-preview", body)
        self.assertFalse(info["blocked"])
        return {**body, "token": info["token"]}

    def send(self, body=None):
        return self.b + "/" + self.post(self.b, body or self.preview())["id"]

    def wait(self, path, state=None):
        for _ in range(120):
            row = self.get(path)
            if row["state"] not in ("thinking", "checking") or row["state"] == state:
                return row
            time.sleep(0.025)
        self.fail("job did not finish")

    def test_enable_checks_local_compatibility_only(self):
        self.assertFalse(self.inspection.called)
        self.inspection.side_effect = codex_transport.Unavailable("cli_missing")
        self.enable()
        status = self.get("/assistant")
        self.assertFalse(status["enabled"])
        self.assertEqual(status["cliError"], "cli_missing")
        self.inspection.side_effect = None
        self.enable()
        self.assertEqual(self.get("/assistant")["cli"], "codex-cli 1")
        self.assertFalse(self.transport.called)

    def test_explicit_synthetic_probe(self):
        path = "/assistant/test"
        p = self.post(path + "-preview", {})
        self.assertFalse(self.transport.called)
        self.assertFalse(self.get("/assistant")["enabled"])
        self.assertEqual(self.post(path, {"token": p["token"]}, 409)["code"], "assistant_off")
        self.enable()
        self.post(path, {"token": p["token"], "question": "extra"}, 422)
        self.assertFalse(self.transport.called)
        result = self.post(path, {"token": p["token"]})
        run = self.wait(path + "/" + result["id"])
        self.assertEqual(run["state"], "done")
        self.assertTrue(run["info"]["valid"])
        payload = json.loads(self.pipes[0].inputs[0]["input"][0]["text"])
        self.assertEqual(set(payload), {"question", "columns"})
        self.assertEqual(payload["question"], self.question)
        self.assertEqual(
            payload["columns"],
            [
                {"id": f"column_{i:02}", "type": v}
                for i, v in enumerate(["integer", "integer", "text", "integer", "text"], 1)
            ],
        )
        self.post(path, {"token": p["token"]}, 409)
        self.assertEqual(self.transport.call_count, 1)
        self.assertEqual(self.get(self.history)["used"], 0)

    def test_preview_binding_private_text_and_cross_project(self):
        self.enable()
        body = self.preview()
        swapped = {**body, "context": {**body["context"], "question": "Другой вопрос"}}
        self.post(self.b, swapped, 409)
        self.post(self.b, body, 409)
        for q in ["Касса?", "Как проверить channel?", "Test@example.com"]:
            blocked = {**body, "context": {**body["context"], "question": q}}
            result = self.post(
                self.v + "/agent-preview", {k: v for k, v in blocked.items() if k != "token"}
            )
            self.assertTrue(result["blocked"])
            self.assertFalse(result["token"])
            self.post(self.b, blocked, 422)
        other = self.csv()
        self.c.request("GET", other + "/agent-runs?task=" + self.task, status=404)
        self.assertFalse(self.transport.called)

    def test_persistent_reuse_and_explicit_accept(self):
        self.enable()
        path = self.send()
        run = self.wait(path)
        self.assertEqual(run["state"], "done")
        self.assertEqual(self.send(), path)
        self.assertEqual(self.get(self.history)["used"], 1)
        self.assertEqual(len(self.pipes), 1)
        self.assertNotIn("channel", str(self.pipes[0].inputs))
        self.assertNotIn("0042", str(self.pipes[0].inputs))
        self.c.request("GET", self.csv() + "/agent-runs/" + run["id"], status=404)
        self.close()
        self.start()
        self.assertFalse(self.get("/assistant")["enabled"])
        self.assertEqual(self.get(path)["reply"], run["reply"])
        self.assertEqual(self.transport.call_count, 1)
        self.post(path + "/decision", {"accept": True})
        task = self.get(self.v + "/investigations/" + self.task)
        self.assertEqual(task["revision"], 2)
        self.assertTrue(all(not s["run"] for s in task["steps"]))
        self.assertTrue(self.get(self.history)["runs"][0]["stale"])
        self.assertEqual(self.get(path)["decision"], "accepted")
        self.post(path + "/decision", {"accept": False}, 409)

    def test_cancel_preflight_error_budget_and_explicit_extra(self):
        self.enable()
        self.mode = "missing"
        self.assertEqual(self.wait(self.send())["error"], "cli_missing")
        self.assertEqual(self.get(self.history)["used"], 0)
        self.mode = "wait"
        path = self.send()
        self.assertEqual(self.wait(path, "thinking")["state"], "thinking")
        self.post(self.b, self.preview(), 409)
        self.post(path + "/stop", {})
        self.assertEqual(self.wait(path)["state"], "cancelled")
        self.mode = "failed"
        self.assertEqual(self.wait(self.send())["state"], "error")
        self.assertEqual(self.get(self.history)["used"], 2)
        self.assertEqual(self.post(self.b, self.preview(), 409)["code"], "assistant_budget")
        increase = self.v + "/investigations/" + self.task + "/extend"
        self.assertEqual(self.post(increase, {})["limit"], 3)
        self.post(increase, {}, 409)
        self.mode = "ok"
        self.assertEqual(self.wait(self.send())["state"], "done")
        self.assertEqual(self.get(self.history)["used"], 3)
        self.assertEqual(self.transport.call_count, 4)

    def test_change_version_during_request(self):
        self.enable()
        self.mode = "wait"
        path = self.send()
        self.wait(path, "thinking")
        p = self.post(self.v + "/previews", {"actions": [{"kind": "trim_text", "columnId": "c4"}]})
        self.post(self.v + "/previews/" + p["id"] + "/apply", {"key": "switch"})
        row = self.wait(path)
        self.assertEqual(row["error"], "version_changed")
        self.assertIsNone(row["reply"])
        self.assertEqual(self.pipes[0].calls[-1], "turn/interrupt")
        self.assertEqual(self.get(self.history)["used"], 1)

    def test_bad_output_does_not_change_table_or_show_unverified_numbers(self):
        self.enable()
        for body in ["not json", answer(plan=[step("apply")])]:

            def invoke(control, prompt, schema, body=body):
                control.sending()
                return body

            self.transport.side_effect = invoke
            row = self.wait(self.send())
            self.assertEqual(row["state"], "error")
            self.assertIsNone(row["reply"])
        self.assertEqual(len(self.get(self.v[:-2])["versions"]), 1)
