"""Two isolated assistant turns around real local calculations. No remote calls."""

import json
import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from server import codex_transport
from server.codex_transport import Unavailable
from server.interpretation import Evidence
from tests.local_server import local_server
from tests.test_codex import FakeControl, FakePipe
from tests.test_query_advice import SUGGESTION
from tests.test_report_agent import GRAIN, plan


class InterpretationFlow(unittest.TestCase):
    def setUp(self):
        self.sent = []
        self.prepared = []
        self.response = plan(checks=[{"kind": "duplicates", "columns": []}])
        self.final = None

        def invoke(control, prompt, schema):
            self.prepared.append(schema["title"])
            if control.turn == 2 and self.final == "no-quota":
                raise Unavailable("quota_empty")
            control.sending()
            self.sent.append(prompt)
            control.info["tokens"] = 200
            if control.turn == 1:
                return self.response
            if self.final == "stop":
                control.cancel()
            if self.final:
                return self.final
            data = self.packet()
            group = next(f for f in data["facts"] if f["metric"] == "sum")
            return json.dumps({
                "answer": "Сумма в группе [[%s]] составила [[%s]]." % (group["group"], group["id"]),
                "limitation": "Сумма не объясняет причину различий.",
            })

        self.enterContext(patch.object(codex_transport, "invoke", side_effect=invoke))
        self.enterContext(patch.object(codex_transport, "check_cli", return_value=(None, "test")))
        self.client = self.enterContext(local_server(Path(self.enterContext(TemporaryDirectory()))))
        self.client.request("POST", "/assistant", {"enabled": True})
        self.table()

    def table(self, n=20):
        rows = [f"{i};{'Eastern' if i <= 10 else 'Western'};user{i}@example.org" for i in range(1, n + 1)]
        ids = self.client.confirm(self.client.upload(
            ("Amount;District;email\n" + "\n".join(rows)).encode(), filename="Private.csv"
        ), name="Research")
        self.v = "/projects/{projectId}/datasets/{datasetId}/versions/1".format(**ids)

    def packet(self):
        return json.loads(self.sent[-1].rsplit("DATA\n", 1)[1])

    def ask(self, question="Как различаются продажи?"):
        draft = self.client.request("POST", self.v + "/questions", {
            "epoch": 0, "question": question, "mode": "report", "requestId": uuid4().hex,
        })
        self.path = self.v + "/questions/" + draft["id"]
        self.body = {"purpose": "report", "titles": True, "interpret": True, "context": {
            "taskId": draft["id"], "question": question, "lang": "ru", "section": "analysis",
            "groups": ["size"], "withMeaning": True,
        }}

    def submit(self, state="done"):
        preview = self.client.request("POST", self.v + "/agent-preview", self.body)
        self.assertIn("interpretationPrompt", preview)
        key = self.client.request("POST", self.v + "/agent-runs", {
            **self.body, "token": preview["token"],
        })["id"]
        for _ in range(200):
            row = self.client.request("GET", self.v + "/agent-runs/" + key)
            if row["state"] not in ("checking", "thinking"):
                self.assertEqual(row["state"], state, row)
                return row, self.client.request("GET", self.path)["result"]
            time.sleep(.025)
        self.fail("report timeout")

    def test_one_consent_two_turns_and_local_group_labels(self):
        self.ask()
        single = self.client.request("POST", self.v + "/agent-preview", {**self.body, "interpret": False})
        self.client.request("POST", self.v + "/agent-runs", {**self.body, "token": single["token"]}, status=409)
        self.assertFalse(self.sent)
        row, result = self.submit()
        self.assertEqual(self.prepared, ["ResearchPlan", "Interpretation"])
        self.assertEqual(row["sent"], 2)
        self.assertEqual(row["info"]["tokens"], 400)
        for word in ("Private.csv", "Research", "Eastern", "Western", "user1@", "SELECT", "email"):
            self.assertNotIn(word, self.sent[1])
        facts = self.packet()["facts"]
        self.assertEqual({f["value"]: f["group"] for f in facts if f["metric"] == "sum"},
                         {155: "g1", 55: "g2"})
        self.assertEqual({f["value"]: f["group"] for f in facts if f["metric"] == "avg"},
                         {15.5: "g1", 5.5: "g2"})
        self.assertEqual(result["insight"]["answer"], "Сумма в группе «Western» составила 155.")
        self.assertIn("155", result["insight"]["evidence"][0])
        self.assertEqual(result["checks"][0]["matched"], 0)
        self.assertEqual(self.client.request("GET", self.path)["result"], result)
        self.assertEqual(len(self.sent), 2)

    def test_structure_and_checks_only(self):
        self.response = plan(kind="structure", calculations=[], evidence=["column_01"],
                             checks=[{"kind": "duplicates", "columns": []}])
        self.final = json.dumps({"answer": "Полных повторов сверх первой записи — [[f2]].", "limitation": ""})
        self.ask(GRAIN)
        _, result = self.submit()
        self.assertIn("grain", result)
        self.assertIn("— 0.", result["insight"]["answer"])
        self.assertNotIn("column_03", str(self.packet()["facts"]))
        self.response = plan(checks=[{"kind": "coverage", "columns": ["column_01"]}], calculations=[])
        self.final = json.dumps({"answer": "Пропуски составляют [[f3]].", "limitation": ""})
        self.ask("Где есть пропуски?")
        _, result = self.submit()
        self.assertTrue(result["checksOnly"])
        self.assertIn("0\u00a0%", result["insight"]["answer"])

    def test_no_second_call_for_small_table_or_clarification(self):
        self.table(4)
        self.ask()
        row, result = self.submit()
        self.assertEqual(row["sent"], 1)
        self.assertEqual(result["insight"]["fallback"], "withheld")
        self.response = plan(checks=[], calculations=[], kind="clarification", explanation="Какой период?")
        self.ask()
        row, result = self.submit()
        self.assertEqual(row["reply"]["clarification"], "Какой период?")
        self.assertIsNone(result)
        self.assertEqual(self.prepared, ["ResearchPlan", "ResearchPlan"])

    def test_small_partition_never_sent(self):
        self.table(12)
        self.ask()
        self.final = json.dumps({"answer": "Итого [[f5]].", "limitation": ""})
        _, result = self.submit()
        self.assertFalse(any("group" in f for f in self.packet()["facts"]))
        self.assertEqual(result["groups"][1]["count"], 2)

    def test_forbidden_checks_do_not_run(self):
        for check in [{"kind": "coverage", "columns": ["column_99"]},
                      {"kind": "duplicates", "columns": ["column_01"]},
                      {"kind": "overwrite", "columns": []}]:
            self.response = plan(checks=[check])
            self.ask()
            row, result = self.submit("error")
            self.assertIsNone(result)
            self.assertEqual(row["sent"], 1)

    def test_quota_and_invalid_interpretation_preserve_local_result(self):
        for reply, count, reason in [
            ("no-quota", 1, "quota_empty"),
            ('{"answer":"[[f99]]","limitation":""}', 2, "unverified"),
            ("not json", 2, "invalid_reply"),
        ]:
            self.ask()
            self.final = reply
            row, result = self.submit()
            self.assertEqual(row["sent"], count)
            self.assertEqual(result["value"], 210)
            self.assertEqual(result["insight"]["fallback"], reason)
            self.assertFalse(result["insight"]["answer"])

    def test_stop_discards_second_turn_and_result(self):
        self.ask()
        self.final = "stop"
        row, result = self.submit("cancelled")
        self.assertEqual(row["sent"], 2)
        self.assertIsNone(result)


class ReferenceValidation(unittest.TestCase):
    def test_rounding_and_field_label_in_evidence(self):
        evidence = Evidence({"columns": ["Amount"]}, {"lang": "ru", "columns": [{"id": "column_01"}]})
        evidence.add("median", 24.125, ["c0"], filters=[{"column": "column_01", "op": "filled"}])
        report = evidence.read(json.dumps({"answer": "Медиана — [[f1]].", "limitation": ""}))
        self.assertEqual(report["answer"], "Медиана — 24,13.")
        self.assertEqual(report["evidence"], ["Медиана · Amount · без пропусков — 24,13"])

    def test_unsafe_or_unsubstantiated_text(self):
        evidence = Evidence({"columns": []}, {"lang": "ru", "columns": []})
        evidence.add("rows", 100)
        evidence.add("duplicates", 20)
        for text in ("[[f1]]", "[[f99]]", "15 и [[f2]]", "[[f2]]%", "−[[f2]]",
                     "[[f2]][[f2]]", "[[f2]] и column_22", "[[g1]] [[f2]]", "<a>[[f2]]"):
            with self.subTest(text=text), self.assertRaises(Unavailable):
                evidence.read(json.dumps({"answer": text, "limitation": ""}))

    def test_different_login_blocked_across_processes(self):
        control = FakeControl()
        control.account = ("other", None, "plus")
        pipe = FakePipe("ok")
        with self.assertRaisesRegex(Unavailable, "account_changed"):
            codex_transport.Session(pipe, Path.cwd(), control).run("private", {})
        self.assertFalse(pipe.inputs)
