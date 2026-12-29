"""Synthetic questions against the real HTTP app. No account or model calls."""

import json
import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from server.assistant.query_advice import QUERY_SCHEMA, read_query
from server.assistant.reply import validate_reply
from server.codex import transport as codex_transport
from tests.local_server import local_server
from tests.test_codex import answer

SUGGESTION = {
    "metric": "sum",
    "measure": "column_01",
    "group": "column_02",
    "period": "none",
    "sort": "desc",
    "limit": 10,
    "filters": [],
}


def propose(**kwargs):
    return json.dumps({"query": {**SUGGESTION, **kwargs}, "clarification": ""})


class QueryAdvice(unittest.TestCase):
    def setUp(self):
        self.sent = []
        self.reply = propose()

        def fake(control, prompt, schema):
            control.sending()
            self.sent.append((prompt, schema))
            return self.reply

        self.enterContext(patch.object(codex_transport, "invoke", side_effect=fake))
        self.enterContext(patch.object(codex_transport, "check_cli", return_value=(None, "test")))
        self.c = self.enterContext(local_server(Path(self.enterContext(TemporaryDirectory()))))
        csv = "Amount;District\n" + "".join(
            f"{i};{'Eastern' if i <= 10 else 'Western'}\n" for i in range(1, 21)
        )
        ids = self.c.confirm(self.c.upload(csv.encode()), name="Synthetic")
        self.v = "/projects/{projectId}/datasets/{datasetId}/versions/1".format(**ids)
        self.q = "Сумма column_01 по column_02"
        self.key = self.post(
            "/questions", {"epoch": 0, "question": self.q, "mode": "ai", "requestId": uuid4().hex}
        )["id"]
        self.path = "/questions/" + self.key

    def post(self, path, body, status=200):
        return self.c.request("POST", self.v + path, body, status=status)

    def get(self, path):
        return self.c.request("GET", self.v + path)

    def preview(self, explain=False, **options):
        body = {
            "purpose": "explain" if explain else "query",
            "context": {
                "taskId": self.key,
                "section": "analysis",
                "question": "Что стоит проверить?" if explain else self.q,
                "groups": ["answer"] if explain else [],
                **options,
            },
        }
        info = self.post("/agent-preview", body)
        self.assertFalse(info["blocked"], info)
        for word in ("Amount", "District", "Eastern", "Western", "Synthetic", "SELECT", "parquet"):
            self.assertNotIn(word, info["prompt"])
        return {**body, "token": info["token"]}, info["payload"]

    def send(self, body):
        key = self.post("/agent-runs", body)["id"]
        for _ in range(150):
            row = self.get("/agent-runs/" + key)
            if row["state"] not in ("checking", "thinking"):
                self.assertEqual(row["state"], "done", row)
                return row
            time.sleep(0.025)
        self.fail("no reply")

    def calculate(self, spec):
        return self.post(self.path + "/run", {"epoch": 0, "spec": spec, "requestId": uuid4().hex})[
            "result"
        ]

    def test_suggest_review_run_then_explain(self):
        self.c.request("POST", "/assistant", {"enabled": True})
        body, payload = self.preview()
        self.assertEqual(payload["facts"], [])
        self.assertFalse(self.sent)
        row = self.send(body)
        self.assertEqual(self.sent[0][1], QUERY_SCHEMA)
        spec = row["reply"]["query"]
        self.assertEqual(spec, {**SUGGESTION, "measure": "c0", "group": "c1"})
        self.post("/agent-runs/" + row["id"] + "/decision", {"accept": True})
        self.assertIsNone(self.get(self.path)["result"])
        self.assertEqual(self.calculate(spec)["value"], 210)
        self.assertEqual(len(self.sent), 1)
        body, payload = self.preview(True)
        self.assertEqual(
            payload["calculation"],
            {
                "measure": "column_01",
                "group": "column_02",
                "metric": "sum",
                "period": "none",
                "filtered": False,
            },
        )
        self.assertEqual(
            [(f["group"], f["value"]) for f in payload["facts"]],
            [("group_01", 155), ("group_02", 55)],
        )
        self.reply = answer(
            kind="explanation", plan=[], facts=["f1"], checks=["Проверь состав group_01."]
        )
        self.assertEqual(self.send(body)["reply"]["facts"], [payload["facts"][0]])
        history = self.get("/agent-runs?task=" + self.key)
        self.assertEqual(history["used"], 2)
        self.assertTrue(history["runs"][0]["stale"])
        self.assertFalse(history["runs"][1]["stale"])

    def test_private_filter_and_missing_selection(self):
        self.calculate(
            {
                "metric": "sum",
                "measure": "c0",
                "filters": [{"column": "c1", "op": "eq", "value": "Eastern"}],
            }
        )
        _, payload = self.preview(True)
        self.assertTrue(payload["calculation"]["filtered"])
        self.assertEqual(payload["facts"][0]["value"], 55)
        self.assertNotIn("filters", payload)
        for changes in ({"columns": ["c0"]}, {"groups": []}):
            _, payload = self.preview(True, **changes)
            self.assertEqual(payload["facts"], [])
            self.assertNotIn("calculation", payload)
        self.assertFalse(self.sent)

    def test_small_selection_and_old_preview(self):
        self.c.request("POST", "/assistant", {"enabled": True})
        body, _ = self.preview()
        self.calculate(
            {
                "metric": "sum",
                "measure": "c0",
                "filters": [{"column": "c0", "op": "lt", "value": "5"}],
            }
        )
        self.post("/agent-runs", body, 409)
        _, payload = self.preview(True)
        self.assertEqual(payload["facts"], [])
        self.assertFalse(self.sent)

    def test_only_known_operations_and_aliases(self):
        _, payload = self.preview()
        data = {"columns": ["Amount", "District"]}
        for change in (
            {"sql": "SELECT 1"},
            {"measure": "column_03"},
            {"limit": 101},
            {"metric": "execute"},
            {"filters": [{"column": "column_01", "op": "gt", "value": "9"}]},
        ):
            with self.assertRaises(codex_transport.Unavailable):
                read_query(propose(**change), payload, data)
        suggestion = read_query(
            propose(filters=[{"column": "column_01", "op": "gt"}]), payload, data
        )
        self.assertEqual(
            suggestion["query"]["filters"], [{"column": "c0", "op": "gt", "value": ""}]
        )
        reply = read_query(
            json.dumps({"query": None, "clarification": "Какой показатель сравнить?"}),
            payload,
            data,
        )
        self.assertEqual(reply["kind"], "clarification")
        with self.assertRaises(codex_transport.Unavailable):
            validate_reply(
                answer(kind="explanation", plan=[], checks=["Проверь group_01."]),
                payload,
                "explain",
            )
