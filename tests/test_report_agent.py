"""Question -> reviewed planning turn -> local, immutable evidence. No live model."""

import json
import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from server.assistant.report_agent import RANKING_SCHEMA, REPORT_SCHEMA, read_report
from server.codex import transport as codex_transport
from tests.local_server import local_server
from tests.test_query_advice import SUGGESTION


def plan(**extra):
    return json.dumps(
        {
            "kind": "metrics",
            "explanation": "Сопоставим суммы и средние по группам.",
            "limitation": "Различие не доказывает причину.",
            "calculations": [SUGGESTION, {**SUGGESTION, "metric": "avg"}],
            "descriptions": [],
            "evidence": [],
            **extra,
        }
    )


GRAIN = "Что представляет собой одна строка из таблицы?"


def rank(**extra):
    return json.dumps(
        {
            "kind": "ranking",
            "category": "column_01",
            "group": "column_02",
            "metric": "sum",
            "measure": "column_03",
            "explanation": "Сравниваем общий объём по полю column_03.",
            "limitation": "Цена перевозки здесь не учитывается.",
            **extra,
        }
    )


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
        self.q = self.post(
            "/questions",
            {
                "epoch": 0,
                "question": question,
                "mode": mode,
                "requestId": uuid4().hex,
                **extra,
            },
        )
        self.path = "/questions/" + self.q["id"]
        self.body = {
            "purpose": "report",
            "titles": titles,
            "context": {
                "taskId": self.q["id"],
                "question": question,
                "lang": "ru",
                "section": "analysis",
                "groups": ["size"],
                "withMeaning": True,
            },
        }
        return self.q

    def send(self, state="done", preview=None):
        preview = preview or self.post("/agent-preview", self.body)
        self.assertFalse(preview["blocked"])
        key = self.post("/agent-runs", {**self.body, "token": preview["token"]})["id"]
        for _ in range(300):
            row = self.get("/agent-runs/" + key)
            if row["state"] not in ("checking", "thinking"):
                self.assertEqual(row["state"], state, row)
                return row
            time.sleep(0.025)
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
        self.reply = plan(
            kind="structure",
            calculations=[],
            explanation="Вероятно, это продажа.",
            evidence=["column_01"],
            descriptions=[{"column": "column_01", "meaning": "Сумма покупки."}],
        )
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

    def test_assisted_ranking_uses_one_reviewed_call_and_local_results(self):
        csv = """depot;division;mass;waybill_id
Alpha;East;3.75;r1
Alpha;East;4;r1
Beta;East;5;r2
Beta;East;1;r3
Alpha;West;2;r4
Beta;West;1;r5
Beta;West;5;r6
"""
        ids = self.client.confirm(self.client.upload(csv.encode()), name="Transport")
        self.v = "/projects/{projectId}/datasets/{datasetId}/versions/1".format(**ids)
        self.ask("Подскажи топ-1 складов по массе грузов для каждого подразделения")
        self.body.update(interpret=True, deep=True)
        p = self.post("/agent-preview", self.body)
        self.assertEqual(p["payload"]["rankLimit"], 1)
        self.assertNotIn("interpretationPrompt", p)
        self.assertNotIn("reviewPrompt", p)
        self.assertFalse(self.sent)
        self.reply = rank()
        # The UI initially requests the standard report. Once the preview identifies
        # a ranking it shows and confirms a single call, with the same consent token.
        self.body.update(interpret=False, deep=False)
        row = self.send(preview=p)
        self.assertEqual(self.sent, [(p["prompt"], RANKING_SCHEMA)])
        self.assertEqual(row["sent"], 1)
        for value in ("Alpha", "Beta", "East", "West", "3.75", "Transport"):
            self.assertNotIn(value, p["prompt"])
        result = self.get(self.path)["result"]
        self.assertEqual(result["runId"], row["id"])
        self.assertNotIn("insight", result)
        answer = result["ranking"]
        self.assertEqual(
            answer["groups"],
            [
                {"label": "East", "items": [{"label": "Alpha", "count": 7.75}]},
                {"label": "West", "items": [{"label": "Beta", "count": 6}]},
            ],
        )
        self.assertIn("«mass»", answer["explanation"])
        self.assertEqual(answer["limit"], 1)
        self.assertEqual(self.get(self.path)["result"]["ranking"], answer)
        self.assertEqual(len(self.sent), 1)

    def test_overall_ranking_and_clarification(self):
        self.ask("Определи топ-1 районов по сумме")
        self.reply = rank(
            category="column_02",
            group=None,
            measure="column_01",
            explanation="Сравним суммы по районам.",
        )
        self.send()
        result = self.get(self.path)["result"]
        self.assertEqual([(g["label"], g["value"]) for g in result["groups"]], [("Western", 155)])
        self.ask("Можешь определить топ-2 лидеров?")
        self.reply = rank(
            kind="clarification",
            category=None,
            group=None,
            measure=None,
            metric=None,
            explanation="По какому показателю выбрать лидеров?",
            limitation="",
        )
        self.assertIn("показателю", self.send()["reply"]["clarification"])
        self.assertIsNone(self.get(self.path)["result"])

    def test_planner_can_choose_group_leaders_without_any_top_keyword(self):
        source = "campus;course;student_id\nA;Art;x\nA;Art;x\nA;Math;y\nA;Math;z\nB;Art;x"
        ids = self.client.confirm(self.client.upload(source.encode()), name="Education")
        self.v = "/projects/{projectId}/datasets/{datasetId}/versions/1".format(**ids)
        self.ask("Какая дисциплина привлекает больше всего студентов в каждом филиале?")
        self.body.update(interpret=True, deep=True)
        choice = {
            "category": "column_02",
            "group": "column_01",
            "metric": "distinct",
            "measure": "column_03",
            "limit": 1,
        }
        self.reply = plan(
            kind="ranking",
            explanation="Считаем каждого студента один раз.",
            limitation="",
            calculations=[choice],
            checks=[],
        )
        preview = self.post("/agent-preview", self.body)
        self.assertNotIn("rankLimit", preview["payload"])
        self.assertIn("reviewPrompt", preview)
        self.assertEqual(self.send(preview=preview)["sent"], 1)
        ranking = self.get(self.path)["result"]["ranking"]
        self.assertEqual(
            ranking["groups"],
            [
                {"label": "A", "items": [{"label": "Math", "count": 2}]},
                {"label": "B", "items": [{"label": "Art", "count": 1}]},
            ],
        )
        self.assertEqual(len(self.sent), 1)
        for invalid in (
            plan(kind="metrics", calculations=[choice]),
            plan(kind="ranking", calculations=[choice, choice]),
            plan(kind="ranking", calculations=[{**choice, "limit": 101}]),
        ):
            with self.assertRaises(codex_transport.Unavailable):
                read_report(
                    invalid, preview["payload"], {"columns": source.splitlines()[0].split(";")}
                )

    def test_model_cannot_override_rank_limit_or_request_unsupported_fields(self):
        data = {"columns": ["Depot", "division", "mass", "order_id", "private"]}
        payload = {
            "rankLimit": 2,
            "task": "analysis",
            "columns": [
                {"id": f"column_{i:02}", "type": t}
                for i, t in enumerate(("text", "text", "decimal", "integer"), 1)
            ],
        }
        for invalid in (
            rank(limit=4),
            rank(category="column_05"),
            rank(group="column_01"),
            rank(metric="count"),
            rank(metric="avg"),
            rank(measure="column_04"),
            rank(measure=None),
            rank(group="c0"),
            rank(category="column_03", measure="column_01"),
            rank(explanation="Итог равен 123"),
            rank(sql="select *"),
            rank(kind="clarification"),
        ):
            with self.subTest(invalid=invalid), self.assertRaises(codex_transport.Unavailable):
                read_report(invalid, payload, data)
        with self.assertRaises(codex_transport.Unavailable):
            read_report(rank(), {**payload, "previous": {"filtered": True}}, data)
        with self.assertRaises(codex_transport.Unavailable):
            read_report(rank(), {**payload, "task": "structure"}, data)
        frequency = read_report(rank(metric="count", measure=None), payload, data)["ranking"]
        self.assertIsNone(frequency["listener"])
        self.assertIsNone(frequency["measure"])
        self.assertEqual(frequency["basis"], "model")

    def test_clarify_or_decline_instead_of_wrong_answer(self):
        self.ask()
        self.reply = plan(
            kind="clarification", explanation="Какой показатель сравнить?", calculations=[]
        )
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
        first = self.ask(
            "По области",
            "manual",
            spec={
                "metric": "sum",
                "measure": "c0",
                "filters": [{"column": "c1", "op": "eq", "value": "Eastern"}],
            },
        )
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
            plan(calculations=[{**SUGGESTION, "filters": [{"column": "column_02", "op": "eq"}]}]),
            plan(calculations=[]),
        ):
            self.ask()
            self.reply = invalid
            self.send("error")
            self.assertIsNone(self.get(self.path)["result"])
