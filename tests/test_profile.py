"""Independent small oracles for the version-one audit algorithms."""

import csv
import json
import unittest
from pathlib import Path

import duckdb
import pyarrow as pa
from pydantic import ValidationError

from server.quality.formats import headers, recognize
from server.quality.plan import Plan
from server.quality.profile import profile


class FormatTests(unittest.TestCase):
    def test_header_collisions_preview_all_three_styles(self):
        names = ["User ID", "user_id", "UserID", "user-id"]
        for style, value in [
            ("snake_case", "user_id"),
            ("camelCase", "userId"),
            ("PascalCase", "UserId"),
        ]:
            for item in headers(names, style):
                self.assertEqual(value, item["suggestion"])
                self.assertTrue({"collision", "style"} <= set(item["warnings"]))
        self.assertEqual(names[0], "User ID")

    def test_header_edges(self):
        examples = [
            ("", "empty"),
            ("a", "duplicate"),
            ("a", "duplicate"),
            ("A", "case"),
            (" Column1 ", "spaces"),
            ("столбец  2", "repeated"),
            ("Пpимер", "scripts"),
            ("№ счета%", "special"),
            ("select", "reserved"),
            ("user", "reserved"),
            ("A\u200bB", "invisible"),
            ("A\xa0B", "invisible"),
            ("x\ty", "invisible"),
            ("unnamed: 0", "generic"),
            ("Field1", "generic"),
            ("123", "database"),
            ("я" * 32, "database"),
        ]
        for item, (_, reason) in zip(
            headers([n for n, _ in examples], "snake_case"), examples, strict=True
        ):
            self.assertIn(reason, item["warnings"])
            self.assertTrue(item["suggestion"].isidentifier())
            self.assertLessEqual(len(item["suggestion"].encode()), 63)
        self.assertEqual(headers(["regular_name", "дата"], "snake_case")[0]["warnings"], [])

    def test_number_formats(self):
        for raw, kind, value in [
            ("1234", "integer", 1234),
            ("-1234", "integer", -1234),
            ("1234.56", "decimal", 1234.56),
            ("1234,56", "decimal", 1234.56),
            ("1 234,56", "decimal", 1234.56),
            ("1\xa0234,56", "decimal", 1234.56),
            ("1,234.56", "decimal", 1234.56),
            ("1.234,56", "decimal", 1234.56),
            ("15%", "percent", 15),
            ("12,5%", "percent", 12.5),
            ("1500 ₽", "money", 1500),
            ("$123.45", "money", 123.45),
            ("€50", "money", 50),
            ("1.25e-05", "decimal", 0.0000125),
            ("(1500.50)", "decimal", -1500.50),
            ("0.001", "decimal", 0.001),
            ("1,234,567", "integer", 1234567),
        ]:
            with self.subTest(raw=raw):
                result = recognize(raw)
                self.assertEqual((result.kind, result.num), (kind, value))
        self.assertEqual(recognize("1,234").options, ("1.234", "1234"))
        for region, comma, dot in [("us", 1234, 1.234), ("ru", 1.234, 1234), ("eu", 1.234, 1234)]:
            self.assertEqual(recognize("1,234", region).num, comma)
            self.assertEqual(recognize("1.234", region).num, dot)
        for raw in [
            "1,234",
            "1.234",
            "0042",
            "000123",
            "1.2.3",
            "1,23,456",
            "$2%",
            "1e999",
            "NA",
            "",
        ]:
            self.assertIsNone(recognize(raw).num)
        for raw in ["false", "true", "нет", "ДА", "Истина", "ЛОЖЬ"]:
            self.assertEqual(recognize(raw).kind, "boolean")

    def test_dates_and_ambiguity(self):
        for d in [
            "29.02.2024",
            "2024-02-29",
            "29/02/2024",
            "02/29/2024",
            "29-02-2024",
            "20240229",
            "29 февраля 2024",
            "29 Feb 2024",
            "February 29, 2024",
        ]:
            self.assertEqual(recognize(d).iso, "2024-02-29", d)
        for d in [
            "29.02.2026",
            "2026-02-31",
            "31/02/2026",
            "00-00-0000",
            "31 апреля 2026",
            "24:00",
            "12:59:60",
        ]:
            self.assertEqual(recognize(d).kind, "invalid", d)
        self.assertEqual(recognize("01/02/2026").options, ("2026-02-01", "2026-01-02"))
        self.assertEqual(recognize("01/02/2026", "us").iso, "2026-01-02")
        self.assertEqual(recognize("01/02/2026", "ru").iso, "2026-02-01")
        self.assertEqual(recognize("13:59").iso, "13:59:00")
        self.assertEqual(recognize("13:59:10").iso, "13:59:10")
        self.assertEqual(recognize("01.03.2026 10:15:00").iso, "2026-03-01T10:15:00")
        self.assertEqual(recognize("2026-03-01 10:15:00").iso, "2026-03-01T10:15:00")
        self.assertEqual(recognize("2026-03-01T02:05:01+03:00").iso, "2026-02-28T23:05:01+00:00")


class ProfileTests(unittest.TestCase):
    def run_profile(self, fields, **params):
        source = pa.table(
            {
                f"c{i}": pa.array(values, type=pa.string())
                for i, values in enumerate(fields.values())
            }
        )
        with duckdb.connect(config={"threads": 2}) as db:
            db.register("input_csv", source)
            db.execute("CREATE TEMP VIEW src AS SELECT row_number() OVER () rid,* FROM input_csv")
            plan = Plan.model_validate(params).validated(len(fields))
            progress = []
            result = profile(db, list(fields), plan, lambda i, n: progress.append((i, n)))
            self.assertEqual(progress[-1], (len(fields), len(fields)))
            json.dumps(result, allow_nan=False)
            for i, p in enumerate(result["profiles"]):
                self.assertEqual(p["filled"] + p["missing"], source.num_rows)
                self.assertEqual(sum(f["count"] for f in p["formats"]), p["filled"])
                self.assertEqual(
                    db.execute(f"SELECT coalesce(sum(n),0) FROM p{i}").fetchone()[0],
                    source.num_rows,
                )
            for f in result["findings"]:
                i = f["columns"][0]
                count = db.execute(
                    f"""SELECT count(*) FROM src JOIN p{i}
                    ON c{i}=v WHERE list_contains(flags,?)""",
                    [f["id"]],
                ).fetchone()[0]
                self.assertEqual(count, f["count"], f)
                self.assertLessEqual(count, f["total"])
            return result

    def test_uploaded_coupon_fixture(self):
        with (Path(__file__).parents[1] / "src/data/coupons_demo.csv").open(
            encoding="utf-8-sig", newline=""
        ) as stream:
            rows = csv.DictReader(stream)
            fields = {k: [] for k in rows.fieldnames}
            for row in rows:
                for k, v in row.items():
                    fields[k].append(v)
        run = self.run_profile(fields)
        self.assertEqual([p["missing"] for p in run["profiles"]], [0, 0, 0, 0, 1])
        self.assertEqual(run["profiles"][4]["distinct"], 3)
        self.assertEqual(run["profiles"][4]["top"][0]["count"], 3)
        self.assertEqual(run["profiles"][2]["role"], "id")
        self.assertIn("0042", run["profiles"][2]["examples"])
        self.assertEqual([f["count"] for f in run["findings"] if f["code"] == "spaces"], [1])
        self.assertFalse(any(f["code"] == "case" for f in run["findings"]))

    def test_blank_table_empty_column_constant(self):
        empty = self.run_profile({"x": []})["profiles"][0]
        self.assertEqual(
            (empty["type"], empty["singletons"], empty["meanLength"]), ("unknown", 0, None)
        )
        run = self.run_profile({"a": ["", ""], "b": ["7", "7"]})
        self.assertEqual([p["distinct"] for p in run["profiles"]], [0, 1])
        self.assertIn("emptyColumn", [f["code"] for f in run["findings"]])
        self.assertIn("constant", [f["code"] for f in run["findings"]])
        self.assertEqual(run["profiles"][1]["stats"]["variance"], 0)

    def test_missing_policy_override_marker_counts(self):
        values = ["", " ", "\t", "NA", " na ", "НЕТ ДАННЫХ", "0", "-1", "999", "9999", "?", "null"]
        base = self.run_profile({"a": values})["profiles"][0]
        self.assertEqual(
            [base[k] for k in ("empty", "space", "token", "service", "missing", "filled")],
            [1, 2, 5, 3, 1, 11],
        )
        self.assertIn({"value": "NA", "count": 2}, base["tokens"])
        settings = {
            "global": {"tokens": ["NA", "0"], "include": ["empty", "space", "token"]},
            "overrides": {
                "1": {"caseSensitive": True, "tokens": ["NA"], "include": ["token", "service"]}
            },
        }
        a, b = self.run_profile({"a": values, "b": values}, **settings)["profiles"]
        self.assertEqual((a["missing"], b["missing"]), (6, 4))
        self.assertEqual((a["token"], b["token"]), (3, 1))

    def test_roles_ranges_and_ambiguities(self):
        fields = {
            "date": ["01/02/2026", "28.02.2026", "31.02.2026"],
            "value": ["1,234", "2.5", "3"],
            "time": ["06:59", "07:00", "07:01"],
            "uid": ["1", "2", "3"],
            "x": ["042", "123", "0042"],
        }
        a, b, c, d, e = self.run_profile(fields)["profiles"]
        self.assertEqual((a["type"], a["matched"]), ("mixed", 2))
        self.assertEqual(a["time"]["min"], "2026-02-28")
        self.assertEqual(len(a["ambiguous"]), 1)
        self.assertEqual(b["stats"]["n"], 2)
        self.assertEqual(c["time"]["span"], "120 s")
        for p in d, e:
            self.assertEqual(p["role"], "id")
            self.assertIsNone(p.get("stats"))
        config = {"global": {"region": "ru"}, "overrides": {"1": {"region": "us"}}}
        a, b, *_ = self.run_profile(fields, **config)["profiles"]
        self.assertEqual(a["time"]["min"], "2026-02-01")
        self.assertEqual(b["stats"]["max"], 1234)

    def test_stats_quantiles_repeats_and_iqr(self):
        vals = ["-1", "0", "1", "1", "2", "3", "4", "5", "100", ""]
        p = self.run_profile({"x": vals})["profiles"][0]
        self.assertEqual((p["distinct"], p["singletons"]), (8, 7))
        s = p["stats"]
        self.assertEqual((s["n"], s["zero"], s["negative"], s["mode"]), (9, 1, 1, 1))
        self.assertEqual((s["min"], s["max"], s["range"]), (-1, 100, 101))
        self.assertEqual((s["q1"], s["median"], s["q3"], s["iqr"]), (1, 2, 4, 3))
        self.assertEqual((s["lower"], s["upper"], s["outliers"]), (-3.5, 8.5, 1))
        self.assertEqual((s["whiskerMin"], s["whiskerMax"]), (-1, 5))
        self.assertEqual(s["outlierExamples"], [100])
        self.assertEqual(sum(b["count"] for b in s["bins"]), 9)
        self.assertAlmostEqual(s["p1"], -0.92)
        self.assertAlmostEqual(s["p5"], -0.6)
        self.assertAlmostEqual(s["p95"], 62)
        self.assertAlmostEqual(s["p99"], 92.4)
        self.assertAlmostEqual(s["mean"], 115 / 9)
        self.assertAlmostEqual(s["variance"], 10057 / 9 - (115 / 9) ** 2)
        self.assertAlmostEqual(s["std"] ** 2, s["variance"])
        wide = self.run_profile({"x": vals}, thresholds={"iqr": 100})["profiles"][0]["stats"]
        self.assertEqual(wide["outliers"], 0)

    def test_sparse_numeric_columns(self):
        for vals in [["8"], ["4", "10"], ["-1", "1", "40"], ["2", "2", "2", "2", "100"]]:
            s = self.run_profile({"v": vals})["profiles"][0]["stats"]
            self.assertIsNone(s["lower"])
            self.assertIsNone(s["upper"])
            self.assertEqual(s["outliers"], 0)
        mixed = self.run_profile(
            {"money": ["$1", "€20"], "v": ["x", ""]}, overrides={"1": {"role": "number"}}
        )
        for p in mixed["profiles"]:
            self.assertIsNone(p.get("stats"))

    def test_numeric_extremes_currency_and_timezone_do_not_corrupt_stats(self):
        run = self.run_profile(
            {
                "amount": ["9007199254740993", "1e308", "1e-500", "-5", "0"],
                "currency": ["$1", "€2", "$1", "$0", "$5"],
                "date": ["2024-01-01 05:00:00", "2024-01-01T04:00:00Z", "", "", ""],
                "rate": ["15%", "12,5%", "10%", "15%", "0%"],
            }
        )
        a, b, c, d = run["profiles"]
        counts = {f["code"]: f["count"] for f in run["findings"]}
        self.assertEqual((counts["precision"], counts["units"], counts["timezone"]), (3, 5, 2))
        self.assertEqual((a["stats"]["n"], a["stats"]["mean"]), (2, -2.5))
        self.assertIsNone(b.get("stats"))
        self.assertIsNone(c.get("time"))
        self.assertEqual(d["stats"]["mean"], 10.5)

    def test_padding_is_not_case_and_ambiguous_units_are_kept(self):
        run = self.run_profile(
            {
                "city": ["Y", "\tY", "\nY", "Y "],
                "price": ["$1,234", "$1.23", "$3.14", "$4.00"],
                "other": [" " * 5000 + "1,234", "1.23", "3.14", "4.00"],
            }
        )
        self.assertNotIn("case", {f["code"] for f in run["findings"]})
        self.assertEqual(run["profiles"][1]["stats"]["n"], 3)
        self.assertEqual(run["profiles"][1]["ambiguous"][0]["choices"], ["$1.234", "$1234"])
        self.assertEqual(len([f for f in run["findings"] if f["code"] == "ambiguous"]), 2)

    def test_format_rule_calendar_and_decimal_separators(self):
        values = ["01/02/2026", "15/02/2026", "02/15/2026", "31/02/2026", ""]
        rules = [
            {"id": "dmy", "column": 0, "kind": "format", "expected": "DD/MM/YYYY", "name": "D"},
            {
                "id": "date",
                "column": 0,
                "kind": "type",
                "expected": "date",
                "name": "Date",
                "missing": "fail",
            },
            {"id": "num", "column": 1, "kind": "format", "expected": "1234,56", "name": "Amount"},
            {
                "id": "ts",
                "column": 2,
                "kind": "format",
                "expected": "ISO 8601 TZ",
                "name": "Timestamp",
            },
        ]
        run = self.run_profile(
            {
                "date": values,
                "price": ["1,234", "2,34", "0,01", "2.36", "non-number"],
                "ts": [
                    "2026-03-01T02:05:01+03:00",
                    "2026-02-28T23:05:01Z",
                    "2026-02-28T23:05:01+07:99",
                    "",
                    "",
                ],
            },
            rules=rules,
        )
        self.assertEqual([r["count"] for r in run["rules"]], [2, 2, 2, 1])
        self.assertEqual(run["profiles"][2]["time"]["span"], "0 s")

    def test_slash_dates_accepted_by_either_valid_format_regardless_of_preference(self):
        rules = [
            {"id": "dmy", "column": 0, "kind": "format", "expected": "DD/MM/YYYY", "name": "D"},
            {"id": "mdy", "column": 0, "kind": "format", "expected": "MM/DD/YYYY", "name": "M"},
        ]
        values = [
            "02/02/2026",
            " 2/03/2026 ",
            "12/12/2026",
            "13/02/2026",
            "02/29/2024",
            "02/29/2025",
            "2026-02-02",
            "02.02.2026",
            "",
        ]
        for region in ("auto", "us", "eu"):
            with self.subTest(region=region):
                result = self.run_profile(
                    {"date": values}, rules=rules, **{"global": {"region": region}}
                )
                self.assertEqual([r["count"] for r in result["rules"]], [4, 4])

    def test_preview_large_values_and_naming_conflict(self):
        value = "a" * 5000
        fields = {"select": [value], "select_field": ["a"]}
        run = self.run_profile(fields)
        p = run["profiles"][0]
        self.assertTrue(p["top"][0]["truncated"])
        self.assertEqual(len(p["top"][0]["value"]), 4097)
        self.assertEqual(p["maxLength"], 5000)
        self.assertTrue({"reserved", "collision"} <= set(p["headerIssues"]))
        self.assertEqual(p["suggested"], "select_field")

    def test_strict_thresholds_and_case(self):
        vals = ["X"] * 95 + ["x", " Y ", "too-long", "\u200b", ""]
        run = self.run_profile(
            {"kind": vals},
            thresholds={"rare": 1.1, "dominant": 95, "missing": 1, "short": 2, "long": 7},
        )
        counts = {f["code"]: f["count"] for f in run["findings"]}
        self.assertEqual(
            [
                counts[k]
                for k in ("dominant", "rare", "short", "long", "invisible", "case", "spaces")
            ],
            [95, 4, 97, 1, 1, 96, 1],
        )
        self.assertNotIn("highMissing", counts)
        equal = self.run_profile({"kind": ["X"] * 95 + list("abcde")})
        self.assertFalse({"rare", "dominant"} & {f["code"] for f in equal["findings"]})
        self.assertIn(
            "candidateKey", {f["code"] for f in self.run_profile({"x": ["a", "b"]})["findings"]}
        )

    def test_rules_and_missing_behaviour(self):
        vals = ["", "0", "1", "1", "20", "-1", "bad"]
        specs = [
            ("required", {}, 1),
            ("unique", {}, 2),
            ("unique", {"missing": "fail"}, 3),
            ("min", {"low": 0}, 2),
            ("min", {"low": 0, "exclusive": True}, 3),
            ("max", {"high": 1}, 2),
            ("range", {"low": 0, "high": 1}, 3),
            ("length", {"low": 2, "high": 2}, 4),
            ("allowed", {"values": ["1", "bad", "x');DROP TABLE src;--"]}, 3),
            ("type", {"expected": "integer"}, 1),
            ("type", {"expected": "decimal"}, 1),
            ("format", {"expected": "1234"}, 1),
            ("required", {"enabled": False}, 0),
        ]
        rules = [
            dict(id=str(j), name=kind, column=0, kind=kind, **opts)
            for j, (kind, opts, _) in enumerate(specs)
        ]
        run = self.run_profile({"price": vals}, rules=rules)
        self.assertEqual([r["count"] for r in run["rules"]], [n for _, _, n in specs])
        self.assertEqual([r["checked"] for r in run["rules"][:3]], [7, 6, 7])
        self.assertEqual(run["rules"][-1]["checked"], 0)
        self.assertEqual(
            self.run_profile({"price": vals}, rules=rules, steps=["profile"])["rules"], []
        )
        for opts in [
            {"kind": "range", "low": 2, "high": 1},
            {"kind": "allowed", "values": []},
            {"kind": "length", "low": -1},
        ]:
            with self.assertRaises(ValidationError):
                Plan.model_validate({"rules": [dict(column=0, id="a", name="A", **opts)]})

    def test_numeric_batches_keep_zeroes_padding_and_exact_integers(self):
        # A block of distinct numeric strings qualifies for vectorized classification.
        values = [str(n) for n in range(1200)] + ["007", "999999999999999", "0", "007"]
        report = self.run_profile(
            {"amount": values}, **{"global": {"role": "number", "services": [], "tokens": []}}
        )
        column = report["profiles"][0]
        self.assertEqual(column["distinct"], 1202)
        self.assertEqual(column["type"], "mixed")
        self.assertEqual(column["stats"]["n"], 1202)
        self.assertEqual(column["stats"]["zero"], 2)
        self.assertEqual(column["stats"]["max"], 999999999999999)
        counts = {f["code"]: f["count"] for f in report["findings"]}
        self.assertEqual(counts["leading"], 2)

    def test_numeric_batches_defer_exceptions_to_full_recognition(self):
        values = [str(n) for n in range(1100)]
        for extra, code in [
            ("20240229", "mixed"),
            ("9007199254740993", "precision"),
            ("1,234", "ambiguous"),
        ]:
            with self.subTest(extra=extra):
                result = self.run_profile(
                    {"amount": values + [extra]}, **{"global": {"services": []}}
                )
                self.assertEqual(result["profiles"][0]["stats"]["n"], 1100)
                self.assertIn(code, {f["code"] for f in result["findings"]})
        report = self.run_profile(
            {"amount": values},
            **{"global": {"services": ["999"], "tokens": [" 999 "], "include": ["token"]}},
        )
        column = report["profiles"][0]
        self.assertEqual(column["tokens"], [{"value": " 999 ", "count": 1}])
        self.assertEqual((column["missing"], column["service"], column["stats"]["n"]), (1, 0, 1099))

    def test_batch_boundary_and_cancellation(self):
        values = [str(i) for i in range(16500)] + ["123"]
        profile_data = self.run_profile({"v": values})["profiles"][0]
        self.assertEqual((profile_data["distinct"], profile_data["singletons"]), (16500, 16499))
        self.assertEqual(profile_data["stats"]["mode"], 123)
        with duckdb.connect() as db:
            db.execute("CREATE TABLE src AS SELECT 'a' c0")

            def interrupt(*args):
                raise InterruptedError()

            with self.assertRaises(InterruptedError):
                profile(db, ["x"], Plan().validated(1), interrupt)
            self.assertEqual(db.execute("SELECT c0 FROM src").fetchall(), [("a",)])
