"""Question -> reviewed planning turn -> local, immutable evidence. No live model."""

import json
import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from server import codex_transport
from server.report_agent import REPORT_SCHEMA
from tests.local_server import local_server
from tests.test_query_advice import SUGGESTION


def plan(**extra):
    return json.dumps({
        "kind": "metrics", "explanation": "Сопоставим суммы и средние по группам.",
        "limitation": "Различие не доказывает причину.",
        "calculations": [SUGGESTION, {**SUGGESTION, "metric": "avg"}],
        "descriptions": [], "evidence": [], **extra,
    })


GRAIN = "Что представляет собой одна строка из таблицы?"


class ReportFlow(unittest.TestCase):
    def setUp(self):
        self.sent = []
        self.reply = plan()

        def fake(control, prompt, schema):
            control.sending()
            self.sent.append((prompt, schema))
            return self.reply

        self.enterContext(patch.object(codex_transport, "invoke", side_effect=fake))
        self.enterContext(patch.object(codex_transport, "check_cli", return_value=(None, "test")))
        self.client = self.enterContext(local_server(Path(self.enterContext(TemporaryDirectory()))))
        csv = "Amount;District;email\n" + "".join(
            f"{i};{'Eastern' if i <= 10 else 'Western'};example{i}@test.org\n" for i in range(1, 21)
        )
        ids = self.client.confirm(self.client.upload(csv.encode()), name="Synthetic")
        self.v = "/projects/{projectId}/datasets/{datasetId}/versions/1".format(**ids)
        self.client.request("POST", "/assistant", {"enabled": True})

    def post(self, path, body, status=200):
        return self.client.request("POST", self.v + path, body, status=status)

    def get(self, path, status=200):
        return self.client.request("GET", self.v + path, status=status)

    def ask(self, question="Как различаются продажи?", mode="report", titles=True, **extra):
        self.q = self.post("/questions", {
            "epoch": 0, "question": question, "mode": mode, "requestId": uuid4().hex, **extra,
        })
        self.path = "/questions/" + self.q["id"]
        self.body = {"purpose": "report", "titles": titles, "context": {
            "taskId": self.q["id"], "question": question, "lang": "ru", "section": "analysis",
            "groups": ["size"], "withMeaning": True,
        }}
        return self.q

    def send(self, state="done"):
        preview = self.post("/agent-preview", self.body)
        self.assertFalse(preview["blocked"])
        key = self.post("/agent-runs", {**self.body, "token": preview["token"]})["id"]
        for _ in range(300):
            row = self.get("/agent-runs/" + key)
            if row["state"] not in ("checking", "thinking"):
                self.assertEqual(row["state"], state, row)
                return row
            time.sleep(.025)
        self.fail("report timeout")

    def test_autonomous_report_one_consent_and_real_calculations(self):
        self.ask()
        preview = self.post("/agent-preview", self.body)
        self.assertEqual(self.sent, [])
        self.assertIn("Amount", preview["prompt"])
        self.assertIn("District", preview["prompt"])
        for word in ("Eastern", "Western", "email", "@test", "Synthetic", ".csv"):
            self.assertNotIn(word, preview["prompt"])
        hidden = self.post("/agent-preview", {**self.body, "titles": False})
        self.assertNotIn("District", hidden["prompt"])
        self.post("/agent-runs", {**self.body, "token": hidden["token"]}, 409)
        self.assertFalse(self.sent)
        row = self.send()
        self.assertEqual(self.sent, [(preview["prompt"], REPORT_SCHEMA)])
        self.assertEqual(row["reply"]["kind"], "report")
        result = self.get(self.path)["result"]
        self.assertEqual(result["value"], 210)
        self.assertEqual([g["value"] for g in result["groups"]], [155, 55])
        other = result["report"]["more"][0]
        self.assertEqual(other["result"]["value"], 10.5)
        self.assertEqual([g["value"] for g in other["result"]["groups"]], [15.5, 5.5])
        self.assertEqual(self.get(self.path + "/records?step=1&bucket=0")["total"], 10)
        self.get(self.path + "/records?step=2", 422)
        self.assertEqual(self.get("/questions")[0]["ready"], 1)
        self.post("/agent-runs", {**self.body, "token": preview["token"]}, 409)

    def test_structure_local_agent_and_dictionary(self):
        local = self.ask(GRAIN, "auto")
        self.assertIn("grain", local["result"])
        self.assertFalse(self.sent)
        self.reply = plan(kind="structure", calculations=[], explanation="Вероятно, это продажа.",
                          evidence=["column_01"], descriptions=[{"column": "column_01", "meaning": "Сумма покупки."}])
        for mode in ("report", "dictionary_ai"):
            self.ask(GRAIN, mode)
            self.send()
            profile = self.get(self.path)["result"]["grain"]
            self.assertEqual(profile["fields"][0]["distinct"], 20)
            self.assertEqual(profile["ai"]["evidence"], ["c0"])
            self.assertEqual(profile["ai"]["descriptions"]["c0"], "Сумма покупки.")
            self.assertEqual(self.get("/questions/dictionary")["id"], self.q["id"])
        self.assertEqual(len(self.get("/questions")), 2)
        self.assertEqual(self.get("/questions/dictionary")["result"]["grain"], profile)
        self.assertFalse(self.get("/dictionary")["fields"][0]["card"]["description"])

    def test_clarify_or_decline_instead_of_wrong_answer(self):
        self.ask()
        self.reply = plan(kind="clarification", explanation="Какой показатель сравнить?", calculations=[])
        self.assertEqual(self.send()["reply"]["clarification"], "Какой показатель сравнить?")
        self.assertIsNone(self.get(self.path)["result"])
        for invalid in (
            plan(calculations=[{**SUGGESTION, "measure": "column_22"}]),
            plan(calculations=[{**SUGGESTION, "metric": "delete"}]),
            plan(explanation="Выручка равна 200"),
            plan(calculations=[{**SUGGESTION, "metric": "rows", "measure": None, "group": None}]),
            plan(sql="SELECT *"),
        ):
            self.ask(GRAIN)
            self.reply = invalid
            self.send("error")
            self.assertIsNone(self.get(self.path)["result"])
        recovered = self.post(self.path + "/local", {"requestId": uuid4().hex, "epoch": 0})
        self.assertEqual(recovered["result"]["grain"]["rows"], 20)

    def test_no_values_or_unsafe_question(self):
        for question in ("Дай данные для Eastern", "Посчитай example5@test.org"):
            self.ask(question)
            preview = self.post("/agent-preview", self.body)
            self.assertTrue(preview["blocked"])
            self.assertFalse(preview["token"])
            self.assertFalse(preview["prompt"])
        self.assertEqual(self.sent, [])

    def test_follow_up_keeps_private_filters_across_all_metrics(self):
        first = self.ask("По области", "manual", spec={
            "metric": "sum", "measure": "c0",
            "filters": [{"column": "c1", "op": "eq", "value": "Eastern"}],
        })
        self.ask("А теперь по регионам?", previousId=first["id"])
        self.send()
        self.assertNotIn("Eastern", self.sent[0][0])
        report = self.get(self.path)["result"]
        self.assertEqual(report["value"], 55)
        self.assertEqual(report["report"]["more"][0]["result"]["value"], 5.5)

    def test_reject_partial_or_invalid_metrics(self):
        for invalid in (
            plan(calculations=[SUGGESTION, {**SUGGESTION, "group": "column_98"}]),
            plan(calculations=[{**SUGGESTION, "metric": "rows", "measure": None, "group": None}]),
            plan(calculations=[{**SUGGESTION, "filters": [{"column":"column_02","op":"eq"}]}]),
            plan(calculations=[]),
        ):
            self.ask()
            self.reply = invalid
            self.send("error")
            self.assertIsNone(self.get(self.path)["result"])
