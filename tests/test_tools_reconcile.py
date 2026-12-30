"""A reconciliation must account for the difference once, on real snapshot files."""

import csv
import io
import unittest
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryDirectory

from tests.local_server import local_server


class ReconcileTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory(prefix="dail-сверка-")
        self.addCleanup(temp.cleanup)
        self.client = self.enterContext(local_server(Path(temp.name)))
        created = self.client.request("POST", "/projects", {"name": "Проверка"}, status=201)
        self.scope = "/projects/" + created["projectId"]
        self.url = self.scope + "/tools/reconcile"

    def source(self, rows, *, compound=False, separate=False):
        scope = "" if separate else self.scope
        preview = self.client.upload(
            ("key;amount;sku\n" + rows).encode(), scope, query="?delimiter=%3B"
        )
        saved = self.client.confirm(preview, scope, name="Другой" if separate else "")
        return {
            "datasetId": saved["datasetId"],
            "versionId": 1,
            "keys": ["c0", "c2"] if compound else ["c0"],
            "amount": "c1",
        }

    def run_pair(self, pair, suffix="", **kwargs):
        return self.client.request("POST", self.url + suffix, pair, **kwargs)

    def test_many_to_many_keys_and_partial_amounts(self):
        pair = {
            "left": self.source("a;60;1\na;40;2\nb;1;1\nb;2;2\n;9;1\nc;20;1\nd;?;1\nf;4;1"),
            "right": self.source("a;10;1\na;50;2\na;35;3\nb;3;1\n;7;1\ne;30;1\nd;5;1\nf;4;1"),
        }
        report = self.run_pair(pair)
        # 60 + 40 + 1 + 2 + 9 + 20 + 4 = 136, and 95 + 3 + 7 + 30 + 5 + 4 = 144.
        self.assertEqual(
            (report["left"], report["right"], report["difference"]), ("136", "144", "-8")
        )
        self.assertEqual((report["invalid"], report["repeated"], report["same"]), (1, 2, 1))
        self.assertEqual(report["issues"], 7)
        self.assertEqual(report["matched"], 4)
        self.assertEqual(
            {r["reason"]: r["difference"] for r in report["reasons"]},
            {
                "missing_key": "2",
                "invalid_amount": "-5",
                "amount": "5",
                "count": "0",
                "left_only": "20",
                "right_only": "-30",
            },
        )
        self.assertEqual(sum(Decimal(r["difference"]) for r in report["rows"]), -8)
        entry = self.run_pair({**pair, "reason": "amount"})["rows"][0]
        self.assertEqual((entry["leftCount"], entry["rightCount"]), (2, 3))
        rows = self.run_pair({**pair, "anchor": entry["anchor"]}, "/records")["rows"]
        self.assertEqual([r["amount"] for r in rows], ["60", "40", "10", "50", "35"])
        self.assertEqual([r["record"] for r in rows], [1, 2, 1, 2, 3])
        blank = next(r for r in report["rows"] if r["reason"] == "missing_key")
        self.assertEqual(
            len(self.run_pair({**pair, "anchor": blank["anchor"]}, "/records")["rows"]), 1
        )

    def test_no_shared_keys_and_empty_reports(self):
        blank = self.source("")
        report = self.run_pair({"left": blank, "right": self.source("")})
        self.assertEqual((report["same"], report["issues"], report["matched"]), (0, 0, 0))
        pair = {"left": self.source("001;1;x"), "right": self.source("1;1;x")}
        report = self.run_pair(pair)
        self.assertEqual((report["difference"], report["issues"], report["matched"]), ("0", 2, 0))

    def test_precision_and_composite_keys(self):
        pair = {
            "left": self.source(
                "a;9 007 199 254 740 993,12345678;1\na;-9;2\nb;0.000000001;1\nc;;1", compound=True
            ),
            "right": self.source(
                "a;9007199254740993.12345677;1\na;-9;3\nb;0;1\nc;bad;1", compound=True
            ),
        }
        report = self.run_pair(pair)
        self.assertEqual(report["difference"], "0.00000001")
        self.assertEqual(report["invalid"], 3)
        self.assertEqual(report["issues"], 5)
        entry = self.run_pair({**pair, "reason": "amount"})["rows"][0]
        self.assertEqual(entry["keys"], ["a", "1"])
        self.assertEqual(entry["left"], "9007199254740993.12345678")

    def test_paged_export_preserves_sign_and_escapes_text(self):
        pair = {
            "left": self.source("=cmd;-12;x\n" + "\n".join(f"{n};{n};x" for n in range(31))),
            "right": self.source("=cmd;-13;x\n0;0;x"),
        }
        start = self.run_pair(pair)
        end = self.run_pair({**pair, "offset": start["pageSize"]})
        self.assertEqual(len({r["anchor"] for r in start["rows"] + end["rows"]}), 31)
        text = self.run_pair(pair, "/export", raw=True).decode("utf-8-sig")
        rows = list(csv.DictReader(io.StringIO(text), delimiter=";"))
        self.assertEqual(len(rows), 31)
        self.assertIn("'=cmd", [r["key_1"] for r in rows])
        self.assertEqual(sum(Decimal(r["known_difference"]) for r in rows), 466)

    def test_two_versions_and_invalid_references(self):
        left = self.source("a ;5;1\na;10;1")
        route = self.scope + "/datasets/" + left["datasetId"] + "/versions/1/previews"
        preview = self.client.request(
            "POST", route, {"actions": [{"kind": "trim_text", "columnId": "c0"}]}
        )
        self.client.request("POST", route + "/" + preview["id"] + "/apply", {"key": "save"})
        pair = {"left": left, "right": {**left, "versionId": 2}}
        result = self.run_pair(pair)
        self.assertEqual(result["issues"], 2)
        self.assertEqual(result["difference"], "0")
        for update in (
            {"amount": "c0"},
            {"amount": "c99"},
            {"keys": ["c0", "c2"]},
            {"keys": ["sql"]},
        ):
            self.run_pair({**pair, "left": {**left, **update}}, status=422)
        self.run_pair({"left": left, "right": left}, status=422)
        other = self.source("x;1;a", separate=True)
        self.run_pair({"left": left, "right": other}, status=404)
        self.run_pair({**pair, "anchor": 999}, "/records", status=404)
