"""Versioned counts, category ties, and preservation of source record numbers."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from tests.local_server import local_server
from tests.test_server import SAMPLE


class DistributionTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory(prefix="DAIL сравнение ")
        self.addCleanup(temp.cleanup)
        self.client = self.enterContext(local_server(Path(temp.name)))

    def upload(self, text):
        refs = self.client.confirm(self.client.upload(text), name="Пример")
        return "/projects/{projectId}/datasets/{datasetId}/versions/".format(**refs)

    def test_coupon_difference_and_version_scoped_drilldown(self):
        versions = self.upload(SAMPLE)
        previews = versions + "1/previews"
        draft = self.client.request(
            "POST", previews, {"actions": [{"kind": "trim_text", "columnId": "c4"}]}
        )
        self.client.request(
            "POST", previews + "/" + draft["id"] + "/apply", {"key": "coupon_check_version_2"}
        )
        for version, counts, ids in (
            (1, [3, 3, 1], [1, 6, 8]),
            (2, [4, 3], [1, 5, 6, 8]),
        ):
            url = versions + str(version) + "/distributions"
            result = self.client.request("GET", url + "?column_id=c4")
            self.assertEqual(result["version"], f"V{version}")
            self.assertEqual(result["total"], 8)
            self.assertEqual(result["missing"], [0, 0, 0, 0, 1])
            self.assertEqual(result["other"], 0)
            self.assertEqual(result["categories"][0]["value"], "Касса")
            self.assertEqual([x["count"] for x in result["categories"]], counts)
            rows = self.client.request("GET", url + "/rows?column_id=c4&bucket=1")
            self.assertEqual([x["id"] for x in rows["rows"]], ids)
            self.assertTrue(all(x["values"][4] == "Касса" for x in rows["rows"]))
            online = self.client.request("GET", url + "/rows?column_id=c4&bucket=2")
            self.assertEqual([x["id"] for x in online["rows"]], [2, 3, 7])
            self.assertEqual(online["rows"][0]["values"][2], "0042")

    def test_tied_categories_other_and_empty_have_separate_members(self):
        text = "id;type\n" + "".join(f"{i};{i % 12:02d}\n" for i in range(120))
        url = self.upload((text + "120;\n121; \n122;NA").encode()) + "1/distributions"
        dist = self.client.request("GET", url + "?column_id=c1")
        self.assertEqual(dist["missing"], [0, 1])
        self.assertEqual([p["value"] for p in dist["categories"]], [f"{i:02d}" for i in range(10)])
        self.assertEqual(dist["other"], 22)
        other = self.client.request("GET", url + "/rows?column_id=c1&bucket=other")
        self.assertEqual(other["total"], 22)
        self.assertEqual({x["values"][1] for x in other["rows"]}, {"10", "11", " ", "NA"})
        missing = self.client.request("GET", url + "/rows?column_id=c1&bucket=missing")
        self.assertEqual([x["id"] for x in missing["rows"]], [121])
        page = self.client.request("GET", url + "/rows?column_id=c1&bucket=10&offset=8&limit=1")
        self.assertEqual(page["total"], 10)
        self.assertEqual(page["rows"][0]["id"], 106)
        last = self.client.request("GET", url + "/rows?column_id=c1&bucket=10&offset=10")
        self.assertEqual(last["rows"], [])
        self.assertEqual(last["total"], 10)

    def test_header_only_and_missing_only(self):
        for text, count in ((b"A,B\n", 0), (b"A,B\nx,\ny,\n", 2)):
            url = self.upload(text) + "1/distributions"
            result = self.client.request("GET", url + "?column_id=c1")
            self.assertEqual(result["total"], count)
            self.assertEqual(result["missing"], [0, count])
            self.assertEqual(result["categories"], [])
            self.assertEqual(result["other"], 0)

    def test_distinct_long_values_through_bucket_id(self):
        prefix = "A" * 4500
        text = f'id,note\n1,{prefix}Y\n2,{prefix}X\n3,"a,\nb"\n4,{prefix}Y\n'
        url = self.upload(text.encode()) + "1/distributions"
        dist = self.client.request("GET", url + "?column_id=c1")
        self.assertTrue(dist["categories"][0]["truncated"])
        self.assertEqual(dist["categories"][0]["count"], 2)
        rows = self.client.request("GET", url + "/rows?column_id=c1&bucket=1")
        self.assertEqual([x["id"] for x in rows["rows"]], [1, 4])
        self.assertEqual(rows["rows"][0]["values"][1], prefix + "Y")

    def test_boundaries_and_ownership(self):
        versions = self.upload(SAMPLE)
        url = versions + "1/distributions"
        for suffix in (
            "?column_id=channel",
            "?column_id=c5",
            "?column_id=c01",
            "/rows?column_id=c4&bucket=missing&limit=51",
            "/rows?column_id=c4&bucket=11",
            "/rows?column_id=c4&bucket=other&offset=-1",
        ):
            self.client.request("GET", url + suffix, status=422)
        self.client.request("GET", versions + "2/distributions?column_id=c4", status=404)
        other = self.upload(SAMPLE)
        foreign = other.split("/datasets/")[0] + "/datasets/" + url.split("/datasets/")[1]
        self.client.request("GET", foreign + "?column_id=c4", status=404)
        self.client.request("GET", foreign + "/rows?column_id=c4&bucket=1", status=404)
