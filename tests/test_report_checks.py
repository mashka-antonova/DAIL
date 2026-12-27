"""Counts for the analyst's checks on temporary synthetic snapshots."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

from server.audit_store import Cancelled
from server.import_csv import DEFAULT_LIMITS, Problem, make_snapshot
from server.investigations import Job
from server.report_checks import run_checks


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
        self.assertEqual(results, [
            {**checks[0], "total": 11, "matched": 2, "distinct": 9},
            {**checks[1], "total": 11, "matched": 3, "distinct": None},
            {**checks[2], "total": 11, "matched": 7, "distinct": 2},
            {**checks[3], "total": 11, "matched": 7, "distinct": 5},
        ])

    def test_single_column_and_beyond_preview(self):
        self.load("Code\n" + "".join(f"{i}\n" for i in range(260)) + "0\n00\n0 \n")
        duplicates, unique = run_checks(
            self.catalog, self.data, [check("duplicates"), check("uniqueness", "c0")]
        )
        self.assertEqual((duplicates["matched"], duplicates["distinct"]), (1, 262))
        self.assertEqual((unique["matched"], unique["distinct"]), (263, 262))

    def test_empty_snapshot_and_cancel(self):
        self.load("id;value\n")
        checks = [check("duplicates"), check("uniqueness", "c0"), check("coverage", "c1")]
        results = run_checks(self.catalog, self.data, checks)
        self.assertEqual([(r["matched"], r["distinct"]) for r in results], [(0, 0), (0, 0), (0, None)])
        job = Job()
        job.stop()
        with self.assertRaises(Cancelled):
            run_checks(self.catalog, self.data, checks, job)

    def test_invalid_plans_rejected_before_opening_snapshot(self):
        data = {"columns": ["A", "B", "C", "D", "E"]}
        self.assertEqual(run_checks(None, data, []), [])
        for bad in (
            None, {}, [None], [{}], [{"kind": "duplicates", "columns": [], "sql": ""}],
            [{"kind": "coverage", "columns": "c0"}], [check("other")],
            [check("coverage", "c0; DROP TABLE src")], [check("coverage", "c5")],
            [check("coverage", "c00")], [check("coverage", [])],
            [check("duplicates", "c0")], [check("coverage", "c0", "c1")],
            [check("uniqueness")], [check("uniqueness", "c0", "c0")],
            [check("uniqueness", "c0", "c1", "c2", "c3")],
            [check("coverage", f"c{i}") for i in range(5)],
            [check("duplicates"), check("duplicates")],
            [check("uniqueness", "c1", "c0"), check("uniqueness", "c0", "c1")],
        ):
            with self.subTest(bad=bad), self.assertRaises(Problem):
                run_checks(None, data, bad)
