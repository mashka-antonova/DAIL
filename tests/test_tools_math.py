"""Business rules, before/after and isolated counterfactuals on real CSV snapshots."""

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from server.core.errors import Problem
from server.projects.import_csv import DEFAULT_LIMITS, make_snapshot
from server.tools.calculation import MetricSpec, calculate, validate


def indexed(rows, key="kind"):
    return {row[key]: row for row in rows}


class MetricMath(unittest.TestCase):
    def setUp(self):
        area = TemporaryDirectory(prefix="dail-metric-")
        self.addCleanup(area.cleanup)
        self.root = Path(area.name)

    def snapshot(self, data):
        return self.root / str(data["versionId"]) / "v1.parquet"

    def load(self, csv, version=1):
        data = {"versionId": version, "id": "orders"}
        path = self.snapshot(data).parent
        path.mkdir()
        (path / "original.csv").write_text(csv, encoding="utf-8")
        return {**make_snapshot(path, "utf-8", ";", DEFAULT_LIMITS), **data}

    def test_volume_and_average_reconcile_a_fall_despite_more_orders(self):
        old = self.load("group;amount\n" + "A;100\n" * 40)
        new = self.load("group;amount\n" + "A;70\n" * 50, 2)
        result = calculate(self, new, {"kind": "sum", "columnId": "c1"}, old)
        self.assertEqual(result["delta"], -500)
        self.assertEqual(result["drivers"], {"volume": 1000, "average": -1500})

    def test_mix_effect_requires_the_same_populations(self):
        old = self.load("g;ok\n" + "A;1\n" * 72 + "A;0\n" * 8 + "B;1\n" * 8 + "B;0\n" * 12)
        new = self.load("g;ok\n" + "A;1\n" * 19 + "A;0\n" + "B;1\n" * 40 + "B;0\n" * 40, 2)
        rule = {"kind": "share", "columnId": "c1", "match": "1", "groupBy": "c0"}
        result = calculate(self, new, rule, old)
        self.assertEqual(result["delta"], -21)
        self.assertEqual(result["drivers"], {"within": 6, "mix": -27})
        missing_group = self.load("g;ok\nA;1\nA;0\n", 3)
        self.assertIsNone(calculate(self, missing_group, rule, old)["drivers"])

    def test_net_revenue_filtered_in_both_versions_with_category_entry_and_exit(self):
        old = self.load(
            "region;price;discount;returns;state\nA;100;10;20;ok\nB;200;10;0;ok\nC;15;0;0;cancel\n"
        )
        new = self.load(
            "Регион;Цена;Скидка;Возврат;Статус\n"
            "A;200,25;5;5;ok\nC;1 000,50;12;20;ok\nC;90;0;0;cancel\nD;10;;7;ok\n"
            "C;ошибка;0;0;ok\nD;100;35;0;ok\n",
            2,
        )
        rule = {
            "kind": "sum",
            "columnId": "c1",
            "subtract": ["c2", "c3"],
            "groupBy": "c0",
            "filters": [{"columnId": "c4", "op": "eq", "value": "ok"}],
        }
        result = calculate(self, new, rule, old)
        self.assertEqual(result["current"]["value"], 190.25 + 968.50 + 65)
        self.assertEqual(result["current"]["missingExamples"], [4])
        self.assertEqual(result["current"]["invalidExamples"], [5])
        self.assertEqual(result["previous"]["value"], 70 + 190)
        self.assertEqual(result["delta"], 963.75)
        self.assertAlmostEqual(result["relative"], 963.75 / 260 * 100)
        self.assertEqual(result["groups"][0]["label"], "C")
        groups = indexed(result["groups"], "label")
        self.assertEqual(groups["B"]["delta"], -190)
        self.assertEqual(groups["B"]["previousUsed"], 1)
        self.assertEqual(groups["C"]["previousRows"], 0)
        self.assertIsNone(groups["C"]["previous"])
        self.assertEqual(groups["C"]["rows"], 2)
        self.assertEqual(groups["C"]["used"], 1)
        self.assertEqual(sum(row["delta"] for row in groups.values()), result["delta"])
        self.assertNotIn("fillZero", indexed(result["tests"]))
        self.assertEqual(calculate(self, new, rule, old, scenarios=False), {**result, "tests": []})

    def test_share_in_percentage_points_and_alternative_denominator(self):
        old = self.load("group;status\nA;ok\nA;ok\nB;no\nB;no\n")
        data = self.load("group;status\nA;ok\nA;\nA;  \nB;ok\nB;ok\nB;ok \n", 2)
        rule = MetricSpec(kind="share", columnId="c1", match="ok", groupBy="c0")
        result = calculate(self, data, rule, old)
        self.assertEqual(result["current"]["value"], 75)
        self.assertEqual(result["current"]["numerator"], 3)
        self.assertEqual(result["current"]["denominator"], 4)
        self.assertEqual(result["current"]["used"], 4)
        self.assertEqual(result["delta"], 25)
        self.assertEqual(result["relative"], 50)
        self.assertEqual(result["current"]["leader"], "A")
        alternative = indexed(result["tests"])["alternative"]
        self.assertEqual(alternative["value"], 50)
        self.assertEqual(alternative["leader"], "B")
        self.assertTrue(alternative["leaderChanged"])
        self.assertEqual(alternative["examples"], [2, 3])

    def test_ratio_requires_pairs_and_zero_total_denominator_is_undefined(self):
        data = self.load("group;ship;price\nA;1;2\nA;2;8\nB;7;0\nB;;10\nB;9;bad\nB;bad;2\n")
        rule = {"kind": "ratio", "columnId": "c1", "denominatorId": "c2", "groupBy": "c0"}
        result = calculate(self, data, rule)
        summary = result["current"]
        self.assertEqual((summary["missing"], summary["invalid"], summary["used"]), (1, 2, 3))
        self.assertEqual(summary["value"], 100)
        self.assertEqual((summary["numerator"], summary["denominator"]), (10, 10))
        self.assertEqual(summary["leader"], "A")
        self.assertIsNone(indexed(result["groups"], "label")["B"]["value"])
        # 100 * (1/2 + 2/8) / 2. A zero denominator cannot be used per row.
        self.assertEqual(indexed(result["tests"])["alternative"]["value"], 37.5)
        zero = self.load("group;ship;price\nA;1;2\nA;4;-2\n", 2)
        self.assertIsNone(calculate(self, zero, rule)["current"]["value"])

    def test_median_global_imputation_and_exclusion_never_modify_source(self):
        data = self.load("city;income\nA;1\nA;3\nA;\nA;?\nB;3\nB;101\n")
        before = self.snapshot(data).read_bytes()
        rule = {"kind": "avg", "groupBy": "c0", "columnId": "c1"}
        result = calculate(self, data, rule)
        self.assertEqual(result["current"]["value"], 27)
        cases = indexed(result["tests"])
        self.assertEqual(cases["fillMedian"]["value"], 111 / 5)
        self.assertEqual(cases["fillZero"]["value"], 108 / 5)
        self.assertEqual(cases["alternative"]["value"], 3)
        self.assertEqual(cases["dropMax"]["examples"], [6])
        self.assertAlmostEqual(cases["dropMax"]["value"], 7 / 3)
        self.assertEqual(self.snapshot(data).read_bytes(), before)

    def test_duplicate_check_uses_all_fields_and_preserves_original_record_numbers(self):
        data = self.load("city;income;order\nA;999;z\nA;2;a\nA;2;a\nA;2;b\nB;5;c\nB;-1;d\n")
        rule = {
            "kind": "sum",
            "columnId": "c1",
            "groupBy": "c0",
            "filters": [{"columnId": "c2", "op": "ne", "value": "z"}],
        }
        cases = indexed(calculate(self, data, rule)["tests"])
        self.assertEqual(cases["deduplicate"]["examples"], [3])
        self.assertEqual(cases["deduplicate"]["value"], 8)
        self.assertIsNone(cases["deduplicate"]["leader"])
        self.assertTrue(cases["deduplicate"]["tie"])
        self.assertIsNone(cases["deduplicate"]["leaderChanged"])
        self.assertEqual(cases["dropMax"]["examples"], [5])
        self.assertEqual(cases["dropMax"]["value"], 5)

    def test_group_labels_trimming_and_unknown_groups_are_independent(self):
        data = self.load("city;v\nA;7\n A ;6\nB;10\n ;1000\n;3\n")
        result = calculate(self, data, {"kind": "sum", "columnId": "c1", "groupBy": "c0"})
        self.assertEqual(result["current"]["leader"], "B")
        checks = indexed(result["tests"])
        self.assertEqual(checks["trim"]["leader"], "A")
        self.assertEqual(checks["trim"]["value"], 1026)
        self.assertTrue(checks["trim"]["leaderChanged"])
        self.assertEqual(checks["knownGroups"]["leader"], "B")
        self.assertEqual(checks["knownGroups"]["value"], 23)
        self.assertEqual(checks["knownGroups"]["examples"], [4, 5])
        self.assertEqual(indexed(result["groups"], "label")[None]["rows"], 2)

        renamed = self.load("city;v\n A ;8\nB;3\n", 2)
        same = calculate(self, renamed, {"kind": "sum", "columnId": "c1", "groupBy": "c0"})
        self.assertFalse(indexed(same["tests"])["trim"]["leaderChanged"])

    def test_distinct_uses_exact_nonblank_text_not_sum_of_groups(self):
        data = self.load("city;id\nA;001\nA;1\nA; \nB;1\nB; 1\nB;\n")
        result = calculate(self, data, {"kind": "distinct", "columnId": "c1", "groupBy": "c0"})
        self.assertEqual(result["current"]["value"], 3)
        self.assertEqual(result["current"]["used"], 4)
        self.assertEqual(sum(group["value"] for group in result["groups"]), 4)
        self.assertTrue(result["current"]["tie"])
        self.assertEqual(indexed(result["tests"])["alternative"]["value"], 2)

    def test_numbers_are_exact_until_presentation(self):
        data = self.load("x;y\n-999999999999999997;x\n999999999999999998;x\n1,0e20;x\nNaN;x\n")
        report = calculate(self, data, {"kind": "avg", "columnId": "c0"})
        self.assertEqual(report["current"]["value"], 0.5)
        self.assertEqual(indexed(report["tests"])["alternative"]["value"], 0.5)
        self.assertTrue(report["precisionWarning"])
        json.dumps(report, allow_nan=False)
        old = self.load("x;y\n999999999999999997;x\n", 2)
        new = self.load("x;y\n999999999999999998;x\n", 3)
        comparison = calculate(self, new, {"kind": "sum", "columnId": "c0"}, old)
        self.assertEqual(comparison["delta"], 1)
        self.assertTrue(comparison["precisionWarning"])

    def test_filters_are_bound_and_combined_and_equal_values_keep_spelling(self):
        special = "' OR true --"
        data = self.load(f"key;v\n{special};1 200,50\n{special};1,2\nb;2 000,00\n")
        selection = [
            {"columnId": "c0", "op": "eq", "value": special},
            {"columnId": "c1", "op": "gte", "value": "1\u202f200,5"},
        ]
        rule = {"kind": "share", "columnId": "c0", "match": special, "filters": selection}
        point = calculate(self, data, rule)["current"]
        self.assertEqual(point["rows"], 1)
        self.assertEqual(point["value"], 100)
        for op, count in (("lte", 2), ("gt", 1), ("lt", 1), ("gte", 2)):
            result = calculate(
                self, data, {"kind": "count", "filters": [{**selection[1], "op": op}]}
            )
            self.assertEqual(result["current"]["value"], count)

    def test_empty_input_is_not_zero_revenue_and_nonpositive_base_has_no_relative_change(self):
        empty = self.load("a;b\n")
        for kind, expected in (("count", 0), ("sum", None), ("distinct", 0)):
            rule = {"kind": kind, "groupBy": "c0", "columnId": None if kind == "count" else "c1"}
            result = calculate(self, empty, rule)
            self.assertEqual(result["current"]["value"], expected)
            self.assertEqual(result["groups"], [])
            self.assertEqual(result["tests"], [])
        minus = self.load("a;b\n1;-1\n", 2)
        plus = self.load("a;b\n1;10\n", 3)
        for old in (minus, empty):
            report = calculate(self, plus, {"kind": "sum", "columnId": "c1"}, old)
            self.assertIsNone(report["relative"])

    def test_high_cardinality_does_not_invent_a_leader_or_truncate_totals(self):
        data = self.load("k;v\n" + "".join(f"{n};{n}\n" for n in range(10_002)))
        report = calculate(self, data, {"kind": "count", "groupBy": "c0"})
        self.assertEqual(report["current"]["value"], 10_002)
        self.assertTrue(report["groupsLimited"])
        self.assertIsNone(report["current"]["leader"])
        self.assertEqual(report["groups"], [])
        small = self.load("k;v\n" + "".join(f"{n};{n}\n" for n in range(25)), 2)
        report = calculate(self, small, {"kind": "sum", "columnId": "c1", "groupBy": "c0"})
        self.assertEqual(report["groupCount"], 25)
        self.assertEqual(len(report["groups"]), 20)
        self.assertEqual(report["current"]["leader"], "24")

    def test_rejects_bad_signatures_and_cross_table_baselines(self):
        data = self.load("a;b\nA;2\n")
        amount = {"kind": "sum", "columnId": "c1"}
        for rule in [
            {"kind": "count", "columnId": "c0"},
            {"kind": "sum"},
            {"kind": "share", "columnId": "c0", "match": "  "},
            {"kind": "ratio", "columnId": "c1"},
            {"kind": "ratio", "columnId": "c1", "denominatorId": "c1"},
            {**amount, "subtract": ["c1"]},
            {**amount, "subtract": ["c0", "c0"]},
            {**amount, "groupBy": "c99"},
            {**amount, "columnId": "c0;SELECT 1"},
            {**amount, "sql": "SELECT 1"},
            {**amount, "filters": [{"op": "gt", "columnId": "c1", "value": "1e55"}]},
        ]:
            with self.subTest(rule=rule), self.assertRaises(Problem):
                validate(data, rule)
        with self.assertRaises(Problem):
            calculate(self, data, amount, {**data, "id": "products"})
