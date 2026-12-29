"""Report fidelity and privacy checks use real CSV parsing and saved DuckDB results."""

import csv
import tempfile
import unittest
from contextlib import contextmanager
from html.parser import HTMLParser
from pathlib import Path

from server.core.database import database
from server.core.errors import Problem
from server.core.privacy import safe
from server.projects.import_csv import DEFAULT_LIMITS, make_snapshot
from server.quality.engine import ALGORITHM, calculate
from server.quality.plan import Plan
from server.reports import SECTIONS, render


class Inspect(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags = []
        self.links = []
        self.sections = []
        self.words = []

    def handle_starttag(self, tag, attrs):
        self.tags.append(tag)
        if tag == "a":
            self.links.append(dict(attrs)["href"])
        if tag == "details":
            self.sections.append(dict(attrs)["id"])

    def handle_data(self, data):
        self.words.append(data)


@contextmanager
def audit(records, **config):
    with tempfile.TemporaryDirectory(prefix="DAIL-test-report-") as directory:
        root = Path(directory)
        with (root / "original.csv").open("w", newline="", encoding="utf-8-sig") as file:
            csv.writer(file).writerows(records)
        data = make_snapshot(root, "utf-8", "auto", DEFAULT_LIMITS)
        data["name"] = "ExampleShop.csv"
        plan = Plan(**config).validated(len(data["columns"]))
        args = (root / "audit.duckdb", root / "v1.parquet")
        with database(*args) as db:
            result = calculate(db, data, plan, lambda *_: None)
        run = dict(
            **result,
            state="done",
            revision=7,
            time="2026-03-07T10:22:05+00:00",
            algorithm=ALGORITHM,
            durationMs=113,
            data=data,
            settings=plan,
            id="13467900beef12345678901234567890",
            decisions=[],
        )
        # Reopen the result in read-only mode like the production report route.
        with database(*args, reading=True) as db:
            yield db, run


class Reports(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        rows = [
            ["ContactName", "Price", "SalesDate", "Пароль", "CustomerID", "Custom note"],
            ["Alexandra", 15, "2024-01-03", "HIDDENONE", "003803", "<script>boom</script>"],
            ["Alexandra", 15, "2024-01-03", "HIDDENONE", "003803", "<script>boom</script>"],
            ["Alexandra", 22, "2024-05-01", "HIDDENTWO", "003456", "=2+2"],
            ["", 0, "2024-12-01", "HIDDENTWO", "004156", r"C:\Profiles\owner\notes"],
            ["Alexandra", 35, "2024-03-01", "HIDDENTWO", "004163", "x|y"],
            ["Alexandra", 500, "2024-04-04", "HIDDENTWO", "004767", "password=NEVERINCLUDE"],
        ]
        rule = {
            "name": "ShopRange",
            "id": "price",
            "column": 1,
            "kind": "range",
            "low": 1,
            "high": 40,
        }
        ctx = audit(
            rows, question="ShopQuestion", rules=[rule], steps=["profile", "exact", "rules"]
        )
        cls.db, cls.audit = ctx.__enter__()
        cls.addClassCleanup(ctx.__exit__, None, None, None)
        for f in cls.audit["findings"]:
            if f["code"] == "exact":
                f["status"] = "accepted"
        cls.audit["decisions"] = [
            {
                "findingId": "exact",
                "status": "accepted",
                "reason": "SplitPayment",
                "comment": "ManagerNote",
                "time": "2026-03-07T11:00:00+00:00",
            }
        ]

    def test_external_projection_ignores_personal_options(self):
        for fmt in ("html", "md"):
            doc = render(
                self.db,
                self.audit,
                {"format": fmt, "raw": True, "comments": True, "records": [1], "distribution": 0},
            )
            for text in (
                "ContactName",
                "Alexandra",
                "ExampleShop",
                "SalesDate",
                "2024-12-01",
                "ManagerNote",
                "ShopQuestion",
                "ShopRange",
                "003803",
                "13467900",
                "Custom note",
                "SplitPayment",
                "HIDDEN",
                "NEVERINCLUDE",
                "Номера записей",
                "Согласовано",
            ):
                self.assertNotIn(text, doc)
            self.assertIn("Анонимность не гарантируется", doc)
            self.assertIn("Поле 01", doc)
            self.assertIn("• / 6", doc)
            self.assertNotIn("16,67 %", doc)

    def test_html_is_self_contained_and_sections_are_optional(self):
        doc = render(self.db, self.audit, {})
        tree = Inspect()
        tree.feed(doc)
        self.assertNotIn("script", tree.tags)
        self.assertNotIn("img", tree.tags)
        self.assertIn("Content-Security-Policy", doc)
        self.assertTrue(all(href.startswith("#") for href in tree.links))
        self.assertEqual(list(SECTIONS), tree.sections)
        self.assertIn('class="fill"', doc)
        only = render(
            self.db, self.audit, {"lang": "en", "theme": "dark", "sections": ["duplicates"]}
        )
        self.assertIn('data-theme="dark"', only)
        self.assertIn("Exact matches", only)
        self.assertNotIn("Column profiles", only)
        self.assertNotIn('href="#columns"', only)

    def test_partial_report_keeps_canonical_order_without_duplicates(self):
        opts = {"lang": "en", "sections": ["protocol", "columns", "protocol"]}
        tree = Inspect()
        tree.feed(render(self.db, self.audit, opts))
        self.assertEqual(tree.sections, ["columns", "protocol"])
        md = render(self.db, self.audit, {**opts, "format": "md"})
        headings = [line for line in md.splitlines() if line.startswith("## ")]
        self.assertEqual(headings, ["## Column profiles", "## Execution log"])

    def test_finding_labels_preserve_order_and_hide_original_names(self):
        findings = [
            dict(id=str(i), columns=indices, code="missing", severity="warning", count=1, total=6)
            for i, indices in enumerate(([2], [5, 4, 3, 2, 1, 0], list(range(6))))
        ]
        md = render(
            self.db,
            {**self.audit, "findings": findings},
            {"lang": "en", "format": "md", "sections": ["findings"]},
        )
        self.assertIn("| Field 03 |", md)
        self.assertIn("| Field 06, Field 05, Field 04, Field 03, Field 02, Field 01 |", md)
        self.assertEqual(md.count("| All columns |"), 1)
        self.assertNotIn("SalesDate", md)

    def test_standard_contains_saved_source_numbers_but_no_examples_or_comments(self):
        for fmt in ("html", "md"):
            doc = render(
                self.db,
                self.audit,
                {"format": fmt, "raw": True, "comments": True, "mode": "standard"},
            )
            for text in (
                "ContactName",
                "ExampleShop",
                "ShopRange",
                "1, 2",
                "Допустимо",
                "DAIL Quality",
                "16,67 %",
            ):
                self.assertIn(text, doc)
            for text in (
                "Alexandra",
                "ManagerNote",
                "HIDDEN",
                "003803",
                "SplitPayment",
                "NEVERINCLUDE",
            ):
                self.assertNotIn(text, doc)
        self.assertEqual(self.audit["matches"][0]["participants"], 2)
        self.assertEqual(self.audit["rules"][0]["count"], 2)
        self.assertIn("| Полные совпадения | Все столбцы | 1 | 2 | 1 | 0 | 33,33 % |", doc)

    def test_detailed_needs_explicit_consent_and_blocks_sensitive_fields(self):
        basic = {"mode": "detailed", "records": [1, 3, 4, 5, 6], "distribution": 0}
        doc = render(self.db, self.audit, basic)
        for word in ("ManagerNote", "SplitPayment", "ShopQuestion", "Alexandra"):
            self.assertNotIn(word, doc)
        notes = render(self.db, self.audit, {**basic, "comments": True})
        self.assertIn("ManagerNote", notes)
        self.assertNotIn("Alexandra", notes)
        for fmt in ("html", "md"):
            doc = render(self.db, self.audit, {**basic, "format": fmt, "raw": True, "lang": "en"})
            self.assertIn("Alexandra", doc)
            self.assertIn("All non-missing values", doc)
            for word in (
                "HIDDENONE",
                "HIDDENTWO",
                "NEVERINCLUDE",
                "Profiles",
                "ManagerNote",
                "Пароль",
            ):
                self.assertNotIn(word, doc)
            self.assertNotIn("<script>", doc)
            self.assertIn("&lt;script&gt;", doc)
            self.assertIn("&#x27;=2+2" if fmt == "html" else "'=2+2", doc)
            if fmt == "md":
                self.assertIn(r"x\|y", doc)

    def test_untrusted_options_are_rejected(self):
        for options in (
            {"format": "pdf"},
            {"mode": "share"},
            {"lang": "en<script>"},
            {"raw": "false"},
            {"sections": ["private"]},
            {"sections": []},
            {"mode": "detailed", "raw": True, "records": [999]},
            {"mode": "detailed", "raw": True, "distribution": -1},
            {"mode": "detailed", "raw": True, "distribution": 3},
        ):
            with self.subTest(options=options), self.assertRaises(Problem):
                render(self.db, self.audit, options)
        with self.assertRaises(Problem):
            render(self.db, {**self.audit, "state": "cancelled"}, {})

    def test_empty_table_and_disabled_steps(self):
        with audit([["price", "item"]], steps=["profile"]) as (db, run):
            doc = render(db, run, {"format": "md", "mode": "standard", "lang": "en"})
        self.assertNotIn("NaN", doc)
        self.assertNotIn("0 %", doc.split("## Matches")[0])
        self.assertIn("This step was skipped.", doc)
        self.assertIn("Insufficient data", doc)

    def test_coupon_example_is_not_replaced_by_a_demo_result(self):
        source = Path(__file__).parents[1] / "src/data/coupons_demo.csv"
        with source.open(encoding="utf-8-sig", newline="") as stream:
            rows = list(csv.reader(stream))
        for fill, expected in [("", "1 | 12,5 %"), ("Онлайн", "0 | 0 %")]:
            rows[4][-1] = fill
            with audit(rows) as (db, result):
                report = render(db, result, {"mode": "standard", "format": "md"})
                self.assertIn(f"| channel | {int(not fill)} | 0 | 0 | 0 | {expected} |", report)
                self.assertIn("| 2 / 8 | 25 % | 2, 3 |", report)
                self.assertNotIn("0042", report)
                self.assertEqual(render(db, result, {"mode": "standard", "format": "md"}), report)

    def test_joint_missingness_and_charts_share_the_saved_result(self):
        rows = [
            ["A", "B", "Amount"],
            ["", "", 1],
            ["", "", 2],
            ["Q", "abc", 3],
            ["Q", "abc", 4],
            ["q", "abc", 100],
        ]
        with audit(rows, steps=["profile", "normalized"]) as (db, result):
            report = render(db, result, {"mode": "standard", "lang": "en"})
            self.assertIn("A × B · 2 / 5", report)
            self.assertIn('class="plot"', report)
            self.assertIn("Additional repeats after normalisation", report)
            self.assertIn("match(exact) → match(normalized)", report)
            protected = render(db, result, {"lang": "en"})
            self.assertNotIn("A × B", protected)
            self.assertNotIn('class="plot"', protected)

    def test_redaction_applies_across_fields_and_path_styles(self):
        for text in (
            r"D:\Documents\client",
            r"\\server\share\file",
            "/tmp/work/result",
            "токен доступа",
            "api_key=hide",
            "PaSSwOrD",
            "пароль",
            "Bearer abc",
            "Secret value",
            "auth\u200b_token",
            "ｐａｓｓｗｏｒｄ",
            "паро\u200bль",
            "file:///tmp/test",
        ):
            self.assertEqual(safe(text), "•••")
        for text in ("=CMD()", "  @sum", "-15", "+SUM(a)"):
            self.assertTrue(safe(text).startswith("'"))
        self.assertEqual(safe("=A\nB"), "'=A↵B")
        self.assertEqual(safe("a\t\x00b\u200b"), "a⇥b")
        self.assertEqual(safe("Город · №５"), "Город · №５")
