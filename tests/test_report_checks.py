"""Counts for the analyst's checks on temporary synthetic snapshots."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

from server.analysis.checks import run_checks
from server.analysis.distributions import LABEL_LENGTH
from server.core.errors import Problem
from server.projects.import_csv import DEFAULT_LIMITS, make_snapshot
from server.quality.store import Cancelled
from server.studies.service import Job


def check(kind, *columns):
    return {"kind": kind, "columns": list(columns)}


class ReportChecksTest(unittest.TestCase):
    def load(self, csv):
        root = Path(self.enterContext(TemporaryDirectory(prefix="dail-checks-")))
        (root / "original.csv").write_text(csv, encoding="utf-8")
        self.data = make_snapshot(root, "utf-8", ";", DEFAULT_LIMITS)
        self.catalog = SimpleNamespace(snapshot=lambda _: root / "v1.parquet")

    def test_exact_duplicates_and_complete_tuples(self):
        self.load(
            "rid;drop table src;Comment\n"
            "ab;c;secret\nab;c;secret\nab;c;secret\n"
            "a;bc;secret\nab;c;Other\nab;c;other\nab;c;other \n"
            "a;;secret\na; \t;secret\na;\u00a0;secret\n;bc;secret\n"
        )
        # Two copies beyond the first. ("ab","c") and ("a","bc") differ.
        checks = [
            check("duplicates"),
            check("coverage", "c1"),
            check("uniqueness", "c0", "c1"),
            check("uniqueness", "c0", "c1", "c2"),
        ]
        results = run_checks(self.catalog, self.data, checks, Job())
        self.assertEqual(
            results,
            [
                {**checks[0], "total": 11, "matched": 2, "distinct": 9},
                {**checks[1], "total": 11, "matched": 3, "distinct": None},
                {**checks[2], "total": 11, "matched": 7, "distinct": 2},
                {**checks[3], "total": 11, "matched": 7, "distinct": 5},
            ],
        )

    def test_single_column_and_beyond_preview(self):
        self.load("Code\n" + "".join(f"{i}\n" for i in range(260)) + "0\n00\n0 \n")
        duplicates, unique = run_checks(
            self.catalog, self.data, [check("duplicates"), check("uniqueness", "c0")]
        )
        self.assertEqual((duplicates["matched"], duplicates["distinct"]), (1, 262))
        self.assertEqual((unique["matched"], unique["distinct"]), (263, 262))

    def test_missing_by_rate_with_blank_and_literal_categories(self):
        self.load(
            "Amount;District\n"
            ";A\n ;A\n7;A\n0;A\n8;A\n4;A\n"
            "\u00a0;B\n9;B\n"
            "\t;\n2; \n3;\u202f\n"
            "12;Пропуск\n;A \n"
        )
        by_district = check("missing_by", "c0", "c1")
        reverse = check("missing_by", "c1", "c0")
        summary, swapped = run_checks(self.catalog, self.data, [by_district, reverse], Job())
        self.assertEqual((summary["total"], summary["matched"], summary["groupCount"]), (13, 5, 5))
        self.assertIsNone(summary["distinct"])
        self.assertFalse(summary["truncated"])
        # B has fewer missing records than A, but a larger share of its own rows.
        self.assertEqual(
            [(g["label"], g["missing"], g["total"], g["pct"]) for g in summary["groups"]],
            [
                ("A ", 1, 1, 100),
                ("B", 1, 2, 50),
                ("A", 2, 6, 100 / 3),
                (None, 1, 3, 100 / 3),
                ("Пропуск", 0, 1, 0),
            ],
        )
        self.assertTrue(all(not g["truncated"] for g in summary["groups"]))
        self.assertEqual(swapped["matched"], 3)

    def test_missing_by_groups_are_limited_after_aggregation(self):
        prefix = "A" * LABEL_LENGTH
        self.load(
            "Amount;Name\n"
            + "".join(f";{prefix}{i}\n" for i in range(52))
            + f";{prefix}0\n1;Rest\n"
        )
        (result,) = run_checks(self.catalog, self.data, [check("missing_by", "c0", "c1")])
        self.assertEqual((result["total"], result["matched"], result["groupCount"]), (54, 53, 53))
        self.assertTrue(result["truncated"])
        groups = result["groups"]
        self.assertEqual(len(groups), 50)
        self.assertTrue(all(g["truncated"] and g["label"] == prefix for g in groups))
        self.assertEqual(groups[0]["total"], 2)
        self.assertTrue(all(g["total"] == 1 for g in groups[1:]))

    def test_empty_snapshot_and_cancel(self):
        self.load("id;value\n")
        checks = [check("duplicates"), check("uniqueness", "c0"), check("coverage", "c1")]
        results = run_checks(self.catalog, self.data, checks)
        self.assertEqual(
            [(r["matched"], r["distinct"]) for r in results], [(0, 0), (0, 0), (0, None)]
        )
        (empty,) = run_checks(self.catalog, self.data, [check("missing_by", "c0", "c1")])
        self.assertEqual((empty["matched"], empty["groupCount"], empty["groups"]), (0, 0, []))
        job = Job()
        job.stop()
        with self.assertRaises(Cancelled):
            run_checks(self.catalog, self.data, checks, job)

    def test_invalid_plans_rejected_before_opening_snapshot(self):
        data = {"columns": ["A", "B", "C", "D", "E"]}
        self.assertEqual(run_checks(None, data, []), [])
        for bad in (
            None,
            {},
            [None],
            [{}],
            [{"kind": "duplicates", "columns": [], "sql": ""}],
            [{"kind": "coverage", "columns": "c0"}],
            [check("other")],
            [check("coverage", "c0; DROP TABLE src")],
            [check("coverage", "c5")],
            [check("coverage", "c00")],
            [check("coverage", [])],
            [check("missing_by", "c0")],
            [check("missing_by", "c0", "c0")],
            [check("missing_by", "c0", "c1; DROP TABLE src")],
            [check("missing_by", "c0", "c1"), check("missing_by", "c0", "c1")],
            [check("duplicates", "c0")],
            [check("coverage", "c0", "c1")],
            [check("uniqueness")],
            [check("uniqueness", "c0", "c0")],
            [check("uniqueness", "c0", "c1", "c2", "c3")],
            [check("coverage", f"c{i}") for i in range(5)],
            [check("duplicates"), check("duplicates")],
            [check("uniqueness", "c1", "c0"), check("uniqueness", "c0", "c1")],
        ):
            with self.subTest(bad=bad), self.assertRaises(Problem):
                run_checks(None, data, bad)
