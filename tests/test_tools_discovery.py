"""Independent checks for project-wide discovery on actual temporary CSV uploads."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from server.projects.catalog import Catalog
from server.tools.discovery import scan
from tests.local_server import local_server


class DiscoveryTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.c = self.enterContext(local_server(self.root))

    def load(self, csv, project=""):
        preview = self.c.upload(csv.encode(), query="?delimiter=%2C")
        args = {"projectId": project} if project else {"name": "Проверка"}
        refs = self.c.confirm(preview, **args)
        self.path = "/projects/" + refs["projectId"] + "/tools/discovery"
        return refs

    def discover(self, **body):
        return self.c.request("POST", self.path, body)

    def test_group_means_months_and_event_denominators(self):
        self.load(
            "Регион,Выручка,Класс,Дата\n"
            + " Восток ,10,A,2025-12-01\n" * 10
            + "Восток,20,,2025-12-11\n" * 10
            + "Запад,60,B,2026-01-02\n" * 20
        )
        result = self.discover()
        by_kind = {f["kind"]: f for f in result["findings"] if f["dimension"] != "Класс"}
        avg, month = by_kind["average"], by_kind["monthly"]
        self.assertEqual([p["value"] for p in avg["points"]], [60, 15])
        self.assertEqual([p["median"] for p in avg["points"]], [60, 15])
        self.assertEqual([p["size"] for p in avg["points"]], [20, 20])
        self.assertEqual([p["label"] for p in month["points"]], ["2025-12", "2026-01"])
        self.assertEqual([p["value"] for p in month["points"]], [15, 60])
        self.assertEqual([p["value"] for p in by_kind["missing"]["points"]], [0.5, 0])
        self.assertEqual([p["hits"] for p in by_kind["missing"]["points"]], [10, 0])
        share = by_kind["share"]
        self.assertEqual(share["event"], "A")
        self.assertEqual([p["size"] for p in share["points"]], [10, 20])
        self.assertEqual([p["value"] for p in share["points"]], [1, 0])
        self.assertTrue(share["robust"])
        ranks = [f["priority"] for f in result["findings"]]
        self.assertEqual(ranks, sorted(ranks, reverse=True))

    def test_source_scope_full_counts_and_no_mixed_projects(self):
        source = self.load("city,sales\n" + "A,20\n" * 2400 + "B,100\n" * 2600)
        second = self.load("team,value\n" + "A,1\nB,5\n" * 3, source["projectId"])
        all_tables = self.discover()
        self.assertEqual(len(all_tables["sources"]), 2)
        self.assertEqual(len(all_tables["findings"]), 2)
        result = self.discover(datasetId=source["datasetId"])
        self.assertEqual(result["sources"][0]["sample"], 2048)
        self.assertEqual(len(result["findings"]), 1)
        self.assertEqual([p["size"] for p in result["findings"][0]["points"]], [2600, 2400])
        self.load("public,only\n1,1\n")
        self.c.request("POST", self.path, {"datasetId": second["datasetId"]}, status=404)
        self.c.request("POST", self.path, {"extra": "sql"}, status=422)

    def test_numbers_tails_and_tied_cutoffs(self):
        self.load("price,units\n" + "".join(f"{i},{31 - i}\n" for i in range(1, 31)))
        (finding,) = self.discover()["findings"]
        self.assertEqual(finding["kind"], "tails")
        self.assertEqual([p["value"] for p in finding["points"]], [26.5, 4.5])
        self.assertEqual([p["size"] for p in finding["points"]], [8, 8])
        self.load("price,units\n" + "1,1\n" * 15 + "2,10\n" * 3)
        self.assertEqual(self.discover()["findings"], [])

    def test_concentration_excludes_missing_cells_and_signed_measures(self):
        self.load("sales,profit\n" + "100,-1\n" * 4 + "1,0\n" * 36 + ",12\n" * 3)
        (finding,) = self.discover()["findings"]
        self.assertEqual(finding["kind"], "concentration")
        self.assertAlmostEqual(finding["fraction"], 400 / 436)
        self.assertAlmostEqual(finding["withoutMax"], 300 / 336)
        self.assertTrue(finding["robust"])
        self.assertEqual([p["size"] for p in finding["points"]], [4, 36])
        self.assertEqual([p["value"] for p in finding["points"]], [100, 1])

    def test_outlier_driven_mean_is_flagged_and_skipped_months_not_compared(self):
        self.load(
            "region,total,day\n"
            + "East,0,2026-01-01\n" * 6
            + "East,700,2026-01-02\n"
            + "West,50,2026-03-10\n" * 7
        )
        (finding,) = self.discover()["findings"]
        self.assertEqual(finding["kind"], "average")
        self.assertEqual([p["median"] for p in finding["points"]], [0, 50])
        self.assertFalse(finding["robust"])

    def test_sensitive_headers_values_identifiers_and_inadequate_support(self):
        self.load(
            "region,password,customer_id,city,price\n"
            + "A,99,10,secret_value,10\n" * 12
            + "B,40,1,North,11\n" * 12
            + "C,10,6,South,9999\n"
        )
        result = self.discover()
        self.assertEqual(result["findings"], [])
        self.assertNotIn("secret_value", str(result))
        self.assertNotIn("password", str(result))
        self.assertNotIn("customer_id", str(result))

    def test_current_snapshot_and_concurrent_switch(self):
        refs = self.load("region,total\n" + "East,1\nWest,4\n" * 6)
        root = "/projects/{projectId}/datasets/{datasetId}/versions".format(**refs)
        action = {"kind": "rename_column", "columnId": "c1", "newName": "Revenue"}
        preview = self.c.request("POST", root + "/1/previews", {"actions": [action]})
        self.c.request(
            "POST", root + "/1/previews/" + preview["id"] + "/apply", {"key": "discovery"}
        )
        result = self.discover()
        self.assertEqual(result["sources"][0]["versionId"], 2)
        self.assertEqual(result["findings"][0]["measure"], "Revenue")

        def changed(catalog, data):
            report = scan(catalog, data)
            self.c.request("POST", root + "/1/activate", {})
            return report

        with patch("server.tools.discovery.scan", changed):
            error = self.c.request("POST", self.path, {}, status=409)
        self.assertEqual(error["code"], "version_changed")
        self.assertEqual(
            Catalog(self.root).project(refs["projectId"])["datasets"][0]["versionId"], 1
        )
        self.assertEqual(self.discover()["findings"][0]["measure"], "total")
