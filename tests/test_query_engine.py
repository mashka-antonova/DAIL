"""Independent values from synthetic CSVs, with no external database or model."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

from server.analysis.engine import execute, records, validate
from server.core.database import database
from server.core.errors import Problem
from server.projects.import_csv import DEFAULT_LIMITS, make_snapshot

SAMPLE = (
    "Группа;Цена;День;Код\n"
    "Юг;100,90;2024-02-29;02\n"
    "Юг;0.10;01.03.2024;2\n"
    "Север;20;01.02.2024 15:05;2\n"
    "Север;-25.5;2025-11-02T13:15:03;3\n"
    " Восток ;1 205,50;2024-04-04;3\n"
    "Восток; \t;29.02.2023;\n"
    ";не число;не дата;02\n"
    " ;1\u00a0000,25;;02\n"
)
MEASURE = {"measure": "c1", "metric": "sum"}


class QueryEngine(unittest.TestCase):
    def load(self, csv=SAMPLE):
        temp = TemporaryDirectory(prefix="dail-query-")
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        (root / "original.csv").write_text(csv, encoding="utf-8")
        self.table = make_snapshot(root, "utf-8", ";", DEFAULT_LIMITS)
        self.file = root / "v1.parquet"
        self.catalog = SimpleNamespace(snapshot=lambda data: self.file)

    def answer(self, **spec):
        return execute(self.catalog, self.table, spec)

    def rows(self, spec, bucket=None, page=1):
        return records(self.catalog, self.table, spec, bucket, page)

    def test_numeric_measures_and_overall_denominators(self):
        self.load()
        # -25.5, 0.1, 20, 100.9, 1000.25, 1205.5
        for metric, expected in {
            "sum": 2301.25,
            "avg": 2301.25 / 6,
            "median": 60.45,
            "min": -25.5,
            "max": 1205.5,
        }.items():
            with self.subTest(metric=metric):
                r = self.answer(metric=metric, measure="c1", group="c0", limit=2)
                self.assertAlmostEqual(r["value"], expected)
                self.assertEqual(
                    (r["matched"], r["valid"], r["missing"], r["invalid"]), (8, 6, 1, 1)
                )
                self.assertEqual(r["distinct"], 6)
                self.assertEqual(r["groupCount"], 5)
                self.assertEqual(len(r["groups"]), 2)
        r = self.answer(metric="distinct", measure="c3", group="c0")
        # Raw text '02' and '2' stay distinct. The same code may occur in multiple groups.
        self.assertEqual((r["value"], r["valid"], r["missing"]), (3, 7, 1))
        self.assertGreater(sum(g["value"] for g in r["groups"]), 3)
        self.assertEqual(self.answer()["value"], 8)

    def test_decimal_precision_and_unsupported_formats(self):
        self.load(
            "a;b\n1;-100000000000000001\n2;100000000000000002\n3;0,0000000000001\n4;1e309\n5;NaN\n6;1 25\n7;1,250.99\n"
        )
        r = self.answer(metric="median", measure="c1")
        self.assertEqual((r["value"], r["valid"], r["invalid"]), (0.5, 2, 5))
        self.assertTrue(self.answer(metric="max", measure="c1")["precisionWarning"])
        self.assertEqual(self.answer(**MEASURE)["value"], 1)

    def test_periods_and_unrecognized_dates_contain_real_rows(self):
        self.load()
        for period, labels in {
            "day": ["2024-02-01", "2024-02-29", "2024-03-01", "2024-04-04", "2025-11-02", None],
            "month": ["2024-02", "2024-03", "2024-04", "2025-11", None],
            "quarter": ["2024-Q1", "2024-Q2", "2025-Q4", None],
            "year": ["2024", "2025", None],
        }.items():
            spec = {**MEASURE, "period": period, "group": "c2"}
            r = self.answer(**spec)
            self.assertEqual([g["label"] for g in r["groups"]], labels)
            self.assertEqual((r["invalidDates"], r["missingDates"]), (3, 1))
            self.assertEqual(r["groups"][-1]["value"], 1000.25)
            self.assertEqual(r["groups"][-1]["valid"], 1)
        self.assertEqual([row["id"] for row in self.rows(spec, 2)["rows"]], [6, 7, 8])
        self.assertEqual([row["id"] for row in self.rows(spec, 0)["rows"]], [1, 2, 3, 5])

    def test_unicode_blanks_and_invalid_year_match_the_analyst(self):
        self.load("a;b\n\u2003;0000-03-02\n\u2009 3,60\u2009;29.02.2024T15:22\n\v;04.03.0000\n")
        spec = {"metric": "sum", "measure": "c0", "group": "c1", "period": "day"}
        result = self.answer(**spec)
        self.assertEqual((result["missing"], result["invalidDates"], result["value"]), (2, 2, 3.6))
        self.assertEqual([x["label"] for x in result["groups"]], ["2024-02-29", None])
        self.assertEqual([x["id"] for x in self.rows(spec, 1)["rows"]], [1, 3])
        self.assertEqual(self.answer(filters=[{"column": "c0", "op": "empty"}])["matched"], 2)

    def test_all_filter_operators_and_intersection(self):
        self.load()
        for col, op, value, ids in [
            ("c3", "eq", "02", [1, 7, 8]),
            ("c0", "ne", "Восток", [1, 2, 3, 4, 5, 7, 8]),
            ("c0", "contains", "вОсТ", [5, 6]),
            ("c1", "gt", "100,90", [5, 8]),
            ("c1", "gte", "100,90", [1, 5, 8]),
            ("c1", "lt", "0", [4]),
            ("c1", "lte", "0,10", [2, 4]),
            ("c1", "empty", "", [6]),
            ("c0", "filled", "", [1, 2, 3, 4, 5, 6]),
            ("c2", "before", "1.3.2024", [1, 3]),
            ("c2", "after", "2024-03-01", [4, 5]),
        ]:
            with self.subTest(op=op):
                spec = {"metric": "rows", "filters": [{"column": col, "op": op, "value": value}]}
                self.assertEqual([r["id"] for r in self.rows(spec)["rows"]], ids)
        filters = [
            {"column": "c1", "op": "gt", "value": "1"},
            {"column": "c2", "op": "before", "value": "1.3.2024"},
            {"column": "c0", "op": "eq", "value": "Юг"},
            {"column": "c1", "op": "filled"},
        ]
        self.assertEqual(self.answer(**MEASURE, filters=filters)["value"], 100.9)
        self.assertEqual(self.rows({"filters": filters})["rows"][0]["cells"][-1], "02")

    def test_exact_sql_reproducibility_and_user_text_is_bound(self):
        literal = "A%_'β"
        self.load(f"private title;деньги\n{literal};10\nAfooX'β;7\n")
        before = self.file.read_bytes()
        spec = {**MEASURE, "filters": [{"column": "c0", "op": "contains", "value": literal}]}
        r = self.answer(**spec)
        self.assertEqual((r["matched"], r["value"]), (1, 10))
        self.assertEqual(r["params"], [literal])
        for private in [literal, "private title", str(self.file)]:
            self.assertNotIn(private, r["sql"])
        with database(Path(":memory:"), self.file) as db:
            row = db.execute(r["sql"], r["params"]).fetchone()
            self.assertEqual((row[3], row[9]), (1, 10))
        self.assertEqual(self.file.read_bytes(), before)

    def test_stable_group_order_pagination_and_clipped_labels(self):
        prefix = "A" * 4100
        self.load("a;b\n" + f"{prefix}y;1\n{prefix}x;1\n" + "B;2\n" * 54)
        spec = {**MEASURE, "group": "c0", "sort": "asc"}
        r = self.answer(**spec)
        self.assertTrue(r["groups"][0]["truncated"])
        self.assertEqual(self.rows(spec, 0)["rows"][0]["id"], 2)
        self.assertEqual(self.rows(spec, 1)["rows"][0]["id"], 1)
        page = self.rows(spec, 2, 2)
        self.assertEqual(page["total"], 54)
        self.assertEqual([x["id"] for x in page["rows"]], [53, 54, 55, 56])
        self.assertEqual(self.rows(spec, 2, 3), {"total": 54, "rows": []})
        for bucket, page in [(3, 1), (-1, 1), (0, 0)]:
            with self.assertRaises(Problem):
                self.rows(spec, bucket, page)

    def test_empty_results_and_invalid_plans(self):
        self.load("a;b\n")
        for spec in [{}, MEASURE, {"metric": "distinct", "measure": "c0"}]:
            r = self.answer(**spec, group="c1")
            self.assertEqual(
                (r["value"], r["groupCount"], r["groups"]), (None if spec == MEASURE else 0, 0, [])
            )
        self.assertEqual(self.rows({}), {"total": 0, "rows": []})
        for spec in [
            {"measure": "c0"},
            {"group": "c2"},
            {"group": "c0 + 1"},
            {"metric": "sum"},
            {"period": "year"},
            {"metric": "rows", "group": "c0"},
            {"limit": 101},
            {"metric": "unknown"},
            {"sql": "select 1"},
            {"limit": True},
            {"filters": [{"column": "c0", "op": "filled"}] * 5},
            {"filters": [{"column": "c0", "op": "lt", "value": "twelve"}]},
            {"filters": [{"column": "c0", "op": "before", "value": "2024-02-30"}]},
            {"filters": [{"column": "c0", "op": "contains", "value": "  "}]},
        ]:
            with self.subTest(spec=spec), self.assertRaisesRegex(Problem, "invalid"):
                validate(self.table, spec)
