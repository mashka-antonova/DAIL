"""Two isolated assistant turns around real local calculations. No remote calls."""

import json
import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from server.assistant.interpretation import Evidence
from server.codex import transport as codex_transport
from server.codex.policy import Unavailable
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
            if callable(self.final):
                return self.final(self.packet(), control.turn)
            if self.final == "stop":
                control.cancel()
            if self.final:
                return self.final
            data = self.packet()
            group = next(f for f in data["facts"] if f["metric"] == "sum")
            return json.dumps(
                {
                    "answer": f"Сумма в группе [[{group['group']}]] составила [[{group['id']}]].",
                    "limitation": "Сумма не объясняет причину различий.",
                }
            )

        self.enterContext(patch.object(codex_transport, "invoke", side_effect=invoke))
        self.enterContext(patch.object(codex_transport, "check_cli", return_value=(None, "test")))
        self.client = self.enterContext(local_server(Path(self.enterContext(TemporaryDirectory()))))
        self.client.request("POST", "/assistant", {"enabled": True})
        self.table()

    def table(self, n=20):
        rows = [
            f"{i};{'Eastern' if i <= 10 else 'Western'};user{i}@example.org"
            for i in range(1, n + 1)
        ]
        ids = self.client.confirm(
            self.client.upload(
                ("Amount;District;email\n" + "\n".join(rows)).encode(), filename="Private.csv"
            ),
            name="Research",
        )
        self.v = "/projects/{projectId}/datasets/{datasetId}/versions/1".format(**ids)

    def packet(self):
        return json.loads(self.sent[-1].rsplit("DATA\n", 1)[1])

    def ask(self, question="Как различаются продажи?"):
        draft = self.client.request(
            "POST",
            self.v + "/questions",
            {
                "epoch": 0,
                "question": question,
                "mode": "report",
                "requestId": uuid4().hex,
            },
        )
        self.path = self.v + "/questions/" + draft["id"]
        self.body = {
            "purpose": "report",
            "titles": True,
            "interpret": True,
            "context": {
                "taskId": draft["id"],
                "question": question,
                "lang": "ru",
                "section": "analysis",
                "groups": ["size"],
                "withMeaning": True,
            },
        }

    def submit(self, state="done"):
        preview = self.client.request("POST", self.v + "/agent-preview", self.body)
        self.assertIn("interpretationPrompt", preview)
        key = self.client.request(
            "POST",
            self.v + "/agent-runs",
            {
                **self.body,
                "token": preview["token"],
            },
        )["id"]
        for _ in range(200):
            row = self.client.request("GET", self.v + "/agent-runs/" + key)
            if row["state"] not in ("checking", "thinking"):
                self.assertEqual(row["state"], state, row)
                return row, self.client.request("GET", self.path)["result"]
            time.sleep(0.025)
        self.fail("report timeout")

    def test_one_consent_two_turns_and_local_group_labels(self):
        self.ask()
        single = self.client.request(
            "POST", self.v + "/agent-preview", {**self.body, "interpret": False}
        )
        self.client.request(
            "POST", self.v + "/agent-runs", {**self.body, "token": single["token"]}, status=409
        )
        self.assertFalse(self.sent)
        row, result = self.submit()
        self.assertEqual(self.prepared, ["ResearchPlan", "Interpretation"])
        self.assertEqual(row["sent"], 2)
        self.assertEqual(row["info"]["tokens"], 400)
        for word in ("Private.csv", "Research", "Eastern", "Western", "user1@", "SELECT", "email"):
            self.assertNotIn(word, self.sent[1])
        facts = self.packet()["facts"]
        self.assertEqual(
            {f["value"]: f["group"] for f in facts if f["metric"] == "sum"}, {155: "g1", 55: "g2"}
        )
        self.assertEqual(
            {f["value"]: f["group"] for f in facts if f["metric"] == "avg"}, {15.5: "g1", 5.5: "g2"}
        )
        self.assertEqual(result["insight"]["answer"], "Сумма в группе «Western» составила 155.")
        self.assertIn("155", result["insight"]["evidence"][0])
        self.assertEqual(result["checks"][0]["matched"], 0)
        self.assertEqual(self.client.request("GET", self.path)["result"], result)
        self.assertEqual(len(self.sent), 2)

    def test_structure_and_checks_only(self):
        self.response = plan(
            kind="structure",
            calculations=[],
            evidence=["column_01"],
            checks=[{"kind": "duplicates", "columns": []}],
        )
        self.final = json.dumps(
            {"answer": "Полных повторов сверх первой записи — [[f2]].", "limitation": ""}
        )
        self.ask(GRAIN)
        _, result = self.submit()
        self.assertIn("grain", result)
        self.assertIn("— 0.", result["insight"]["answer"])
        self.assertNotIn("column_03", str(self.packet()["facts"]))
        self.response = plan(
            checks=[{"kind": "coverage", "columns": ["column_01"]}], calculations=[]
        )
        self.final = json.dumps({"answer": "Пропуски составляют [[f3]].", "limitation": ""})
        self.ask("Где есть пропуски?")
        _, result = self.submit()
        self.assertTrue(result["checksOnly"])
        self.assertIn("0\u00a0%", result["insight"]["answer"])

    def test_structure_receives_only_complete_key_counts_for_identifiers(self):
        rows = [f"privatecode{i // 2};{i % 2};user{i}@example.org" for i in range(20)]
        ids = self.client.confirm(
            self.client.upload(
                ("order_id;item_id;email\n" + "\n".join(rows)).encode(), filename="Orders.csv"
            ),
            name="Keys",
        )
        self.v = "/projects/{projectId}/datasets/{datasetId}/versions/1".format(**ids)
        self.response = plan(
            kind="structure",
            calculations=[],
            evidence=["column_01"],
            checks=[{"kind": "uniqueness", "columns": ["column_01", "column_02"]}],
        )
        self.final = json.dumps({"answer": "В таблице [[f1]] строк.", "limitation": ""})
        self.ask(GRAIN)
        _, result = self.submit()
        self.assertIn(["c0", "c1"], result["grain"]["keys"])
        facts = self.packet()["facts"]
        self.assertEqual(
            [(f["metric"], f["value"]) for f in facts if f["columns"]],
            [("complete", 20), ("unique_tuples", 20)],
        )
        self.assertNotIn("column_03", str(facts))
        for value in ("privatecode", "example.org"):
            self.assertNotIn(value, self.sent[-1])

    def test_no_second_call_for_small_table_or_clarification(self):
        self.table(4)
        self.ask()
        row, result = self.submit()
        self.assertEqual(row["sent"], 1)
        self.assertEqual(result["insight"]["fallback"], "withheld")
        self.response = plan(
            checks=[], calculations=[], kind="clarification", explanation="Какой период?"
        )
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
        for check in [
            {"kind": "coverage", "columns": ["column_99"]},
            {"kind": "duplicates", "columns": ["column_01"]},
            {"kind": "overwrite", "columns": []},
        ]:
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

    def test_deep_consent_and_no_unnecessary_third_call(self):
        self.ask()
        ordinary = self.client.request("POST", self.v + "/agent-preview", self.body)
        self.body["deep"] = True
        self.client.request(
            "POST", self.v + "/agent-runs", {**self.body, "token": ordinary["token"]}, status=409
        )
        self.assertFalse(self.sent)
        self.final = json.dumps(
            {
                "kind": "answer",
                "checks": [],
                "calculations": [],
                "reason": "",
                "answer": "Полных повторов [[f2]].",
                "limitation": "",
            }
        )
        row, result = self.submit()
        self.assertEqual(row["sent"], 2)
        self.assertEqual(self.prepared, ["ResearchPlan", "Review"])
        self.assertNotIn("deepening", result)
        self.assertEqual(result["insight"]["answer"], "Полных повторов 0.")

    def test_followup_computation_uses_results_and_has_one_history_entry(self):
        self.ask()
        self.body["deep"] = True
        self.response = plan(checks=[], calculations=[{**SUGGESTION, "group": None}])

        def compare(packet, turn):
            if turn == 2:
                self.assertEqual(packet["facts"][1]["value"], 210)
                return json.dumps(
                    {
                        "kind": "deepen",
                        "reason": "Разложим сумму [[f2]] по группам.",
                        "calculations": [SUGGESTION],
                        "checks": [],
                        "answer": "",
                        "limitation": "",
                    }
                )
            self.assertEqual(turn, 3)
            high = next(f for f in packet["facts"] if f["value"] == 155)
            self.assertIn(high["id"], packet["additionalFacts"])
            return json.dumps(
                {"answer": f"В [[{high['group']}]] сумма [[{high['id']}]].", "limitation": ""}
            )

        self.final = compare
        row, result = self.submit()
        self.assertEqual((row["sent"], row["info"]["tokens"]), (3, 600))
        self.assertEqual(result["deepening"]["fromStep"], 1)
        self.assertEqual(result["insight"]["answer"], "В «Western» сумма 155.")
        history = self.client.request("GET", self.v + "/agent-runs?task=" + row["task"])
        self.assertEqual((history["limit"], history["used"], len(history["runs"])), (3, 3, 1))
        self.assertEqual(
            self.client.request("GET", self.path + "/records?step=1&bucket=0")["total"], 10
        )
        self.assertFalse(any("Western" in p or "Eastern" in p for p in self.sent))

    def test_unjustified_or_repeated_followup_stops_after_review(self):
        self.response = plan(
            checks=[{"kind": "coverage", "columns": ["column_01"]}], calculations=[]
        )
        for check in [
            {"kind": "coverage", "columns": ["column_01"]},
            {"kind": "missing_by", "columns": ["column_01", "column_02"]},
            {"kind": "coverage", "columns": ["column_99"]},
        ]:
            self.ask()
            self.body["deep"] = True
            self.final = json.dumps(
                {
                    "kind": "deepen",
                    "reason": "Пропусков [[f2]].",
                    "checks": [check],
                    "calculations": [],
                    "answer": "",
                    "limitation": "",
                }
            )
            row, result = self.submit()
            self.assertEqual(row["sent"], 2)
            self.assertIn("fallback", result["insight"])
            self.assertEqual(len(result["checks"]), 1)

    def test_rank_limit_is_not_a_filter_value(self):
        self.ask("Топ-3 самых популярных районов?")
        preview = self.client.request("POST", self.v + "/agent-preview", self.body)
        self.assertFalse(preview["blocked"])
        for question in (
            "Топ-3 районов с кодом 42",
            "Топ-1234567 районов",
            "Топ-3 районов Eastern",
        ):
            self.ask(question)
            preview = self.client.request("POST", self.v + "/agent-preview", self.body)
            self.assertTrue(preview["blocked"])
            self.assertFalse(preview["token"])
        ids = self.client.confirm(
            self.client.upload("Phrase;Area\nТоп-3;North\nТоп-4;South".encode()), name="Топ-5"
        )
        self.v = "/projects/{projectId}/datasets/{datasetId}/versions/1".format(**ids)
        for title in ("Топ-3", "Топ-5"):
            self.ask(title + " товаров")
            self.assertTrue(
                self.client.request("POST", self.v + "/agent-preview", self.body)["blocked"]
            )

    def test_changing_only_sort_does_not_buy_one_more_turn(self):
        self.ask()
        self.body["deep"] = True
        self.final = json.dumps(
            {
                "kind": "deepen",
                "reason": "Повторов [[f2]].",
                "checks": [],
                "calculations": [{**SUGGESTION, "sort": "asc"}],
                "answer": "",
                "limitation": "",
            }
        )
        row, result = self.submit()
        self.assertEqual(row["sent"], 2)
        self.assertEqual(result["insight"]["fallback"], "invalid_reply")


class ReferenceValidation(unittest.TestCase):
    def test_group_rates_cannot_be_swapped(self):
        evidence = Evidence({"columns": ["Kind"]}, {"lang": "ru", "columns": [{"id": "column_01"}]})
        for text, value in [("A", 10), ("B", 30)]:
            group = evidence.group("c0", "none", text)
            evidence.add("group_missing_pct", value, group=group, by="column_01")
        with self.assertRaisesRegex(Unavailable, "unverified"):
            evidence.read(
                json.dumps({"answer": "[[g1]] — [[f2]], [[g2]] — [[f1]].", "limitation": ""})
            )
        correct = evidence.read(
            json.dumps({"answer": "[[g1]] — [[f1]], [[g2]] — [[f2]].", "limitation": ""})
        )
        self.assertIn("«A» — 10", correct["answer"])

    def test_rounding_and_field_label_in_evidence(self):
        evidence = Evidence(
            {"columns": ["Amount"]}, {"lang": "ru", "columns": [{"id": "column_01"}]}
        )
        evidence.add("median", 24.125, ["c0"], filters=[{"column": "column_01", "op": "filled"}])
        report = evidence.read(json.dumps({"answer": "Медиана — [[f1]].", "limitation": ""}))
        self.assertEqual(report["answer"], "Медиана — 24,13.")
        self.assertEqual(report["evidence"], ["Медиана · Amount · без пропусков — 24,13"])

    def test_unsafe_or_unsubstantiated_text(self):
        evidence = Evidence({"columns": []}, {"lang": "ru", "columns": []})
        evidence.add("rows", 100)
        evidence.add("duplicates", 20)
        for text in (
            "[[f1]]",
            "[[f99]]",
            "15 и [[f2]]",
            "[[f2]]%",
            "−[[f2]]",
            "[[f2]][[f2]]",
            "[[f2]] и column_22",
            "[[g1]] [[f2]]",
            "<a>[[f2]]",
        ):
            with self.subTest(text=text), self.assertRaises(Unavailable):
                evidence.read(json.dumps({"answer": text, "limitation": ""}))

    def test_different_login_blocked_across_processes(self):
        control = FakeControl()
        control.account = ("other", None, "plus")
        pipe = FakePipe("ok")
        with self.assertRaisesRegex(Unavailable, "account_changed"):
            codex_transport.Session(pipe, Path.cwd(), control).run("private", {})
        self.assertFalse(pipe.inputs)
