"""Evidence from synthetic local CSVs, without any model or live calls."""

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

from server.analysis.grain import asks_grain, inspect_grain
from server.core.errors import Problem
from server.projects.import_csv import DEFAULT_LIMITS, make_snapshot
from server.quality.store import Cancelled
from server.studies.service import Job


class GrainTest(unittest.TestCase):
    def load(self, csv):
        root = Path(self.enterContext(TemporaryDirectory(prefix="dail-grain-")))
        (root / "original.csv").write_text(csv, encoding="utf-8")
        self.table = make_snapshot(root, "utf-8", ";", DEFAULT_LIMITS)
        self.catalog = SimpleNamespace(snapshot=lambda _: root / "v1.parquet")
        self.fields = [{"columnId": f"c{i}", "card": {}} for i in range(len(self.table["columns"]))]

    def scan(self, job=None):
        value = inspect_grain(self.catalog, self.table, self.fields, job)
        json.dumps(value, allow_nan=False)
        return value

    def test_structure_question_is_not_a_request_to_list_or_count_rows(self):
        for question in (
            "Что представляет собой одна строка из таблицы?",
            "Что означает каждая запись?",
            "Какая гранулярность таблицы?",
            "Что в одной строке?",
            "What does each row represent?",
            "What is the grain of this dataset?",
        ):
            self.assertTrue(asks_grain(question), question)
        for question in (
            "Покажи одну строку",
            "Сколько строк?",
            "Покажи запись 1",
            "Что означает строка №3?",
            "How many rows are missing?",
            "What is the average per row?",
            "What is the number of records?",
        ):
            self.assertFalse(asks_grain(question), question)

    def test_exact_counts_raw_distinct_and_no_private_values(self):
        self.load("order_id;customer_id;Note\n02;A;private-note\n2;A; \t\n3;B;\n4; A; \u00a0\n")
        result = self.scan(Job())
        self.assertEqual(result["rows"], 4)
        self.assertEqual(result["columns"], 3)
        self.assertEqual(result["missing"], 3)
        self.assertEqual(result["filledPct"], 75)
        self.assertEqual([f["distinct"] for f in result["fields"]], [4, 3, 1])
        self.assertEqual(result["keys"], [["c0"]])
        self.assertEqual(result["evidence"], ["c0"])
        self.assertIn("заказ", result["hypothesis"]["ru"])
        self.assertNotIn("private-note", json.dumps(result))

    def test_counts_use_all_records_not_the_dictionary_sample(self):
        self.load("client_id;value\n" + "".join(f"{i};{i}\n" for i in range(260)) + "0;\n")
        result = self.scan()
        self.assertEqual(result["keys"], [])
        self.assertEqual(result["fields"][0]["distinct"], 260)
        self.assertAlmostEqual(result["filledPct"], 100 * 521 / 522)
        self.assertIn("повторяются", result["hypothesis"]["ru"])

    def test_unique_combination_vs_repeated_pairs(self):
        # The first and last pairs would collide if their columns were concatenated.
        csv = "order_id;product_id\nab;c\nab;bc\na;c\na;bc\n"
        self.load(csv)
        result = self.scan()
        self.assertEqual(result["pairs"], [{"columns": ["c0", "c1"], "distinct": 4}])
        self.assertEqual(result["keys"], [["c0", "c1"]])
        self.load(csv + "a;c\n")
        self.assertEqual(self.scan()["keys"], [])
        self.load(csv + "a; \n")
        self.assertFalse(self.scan()["pairs"])

    def test_people_with_financial_fields_does_not_assert_unique_borrowers(self):
        self.load(
            "children;income_type;gender;debt;total_income;purpose;education_id\n"
            "1;X;M;0;500;A;1\n2;X;M;1;350;B;1\n"
        )
        result = self.scan()
        self.assertIn("анкет", result["hypothesis"]["ru"])
        self.assertIn("application", result["hypothesis"]["en"])
        self.assertIn("c4", result["evidence"])
        self.assertIn("c0", result["evidence"])
        self.assertEqual(result["fields"][1]["semantic"], "category")
        self.assertEqual(result["fields"][4]["semantic"], "monetary_amount")
        self.assertEqual(result["fields"][-1]["semantic"], "identifier")
        self.assertIn("задолженност", result["fields"][3]["description"]["ru"])

    def test_saved_local_label_and_description_override_automatic_wording(self):
        self.load("number;'drop table\nA;b\nB;c\n")
        self.fields[0]["card"] = {
            "semantic": "identifier",
            "description": "Учётная карточка",
            "label": "Номер клиента",
        }
        result = self.scan()
        self.assertIn("клиент", result["hypothesis"]["ru"])
        self.assertEqual(result["fields"][0]["description"]["en"], "Учётная карточка")
        self.assertTrue(result["fields"][0]["fromCard"])
        self.assertFalse(result["fields"][1]["fromCard"])
        self.fields.reverse()
        with self.assertRaises(Problem):
            self.scan()

    def test_empty_singleton_and_cancel(self):
        self.load("id;value\n")
        value = self.scan()
        self.assertIsNone(value["filledPct"])
        self.assertEqual(value["keys"], [])
        self.load("id;value\nA;12\n")
        self.assertEqual(self.scan()["keys"], [])
        job = Job()
        job.stop()
        with self.assertRaises(Cancelled):
            self.scan(job)
