"""Independent expected counts over actual CSV uploads via HTTP."""

import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from unittest.mock import patch

from tests.local_server import local_server
from tests.test_server import SAMPLE


class Quality(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory(prefix="DAIL аудит ")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.c = self.enterContext(local_server(self.root))

    def load(self, text):
        r = self.c.confirm(
            self.c.upload(text.encode() if isinstance(text, str) else text),
            name="Проверка",
            oneColumn=True,
        )
        return "/projects/{projectId}/datasets/{datasetId}/versions/1/audits".format(**r)

    def start(self, path, **settings):
        return path + "/" + self.c.request("POST", path, {"settings": settings}, status=202)["id"]

    def wait(self, url, state="done"):
        for _ in range(160):
            v = self.c.request("GET", url)
            if v["state"] not in ("queued", "running"):
                self.assertEqual(v["state"], state)
                return v
            time.sleep(0.05)
        self.fail("timeout")

    def rows(self, url, **filters):
        return self.c.request("POST", url + "/rows", {"filter": filters})

    def test_snapshot_history_decisions_and_restart(self):
        path = self.load(SAMPLE)
        s = self.c.request("GET", path)["settings"]
        self.assertEqual(self.c.request("POST", path + "/plan", {"settings": s})["revision"], 1)
        url = self.start(path, **s)
        r = self.wait(url)
        self.assertEqual(r["profiles"][4]["distinct"], 3)
        self.assertEqual(r["profiles"][2]["role"], "id")
        self.assertEqual(r["missing"]["complete"], 7)
        self.assertEqual(r["missing"]["total"], 1)
        self.assertEqual(r["matches"][0]["participants"], 2)
        self.assertEqual(r["matches"][0]["repeats"], 1)
        for f in r["findings"]:
            self.assertEqual(self.rows(url, finding=f["id"])["total"], f["count"])
        d = url + "/findings/exact/decisions"
        self.c.request("POST", d, {"status": "resolved"}, status=422)
        for status in ("deferred", "review", "accepted"):
            self.c.request("POST", d, {"status": status, "reason": "2, 3"})
        url2 = self.start(path, **s)
        r2 = self.wait(url2)
        self.assertEqual(r2["decisions"], [])
        self.assertTrue(next(f for f in r2["findings"] if f["id"] == "exact")["repeated"])
        self.assertEqual(
            next(f for f in r2["findings"] if f["id"] == "exact")["previous"]["status"], "accepted"
        )
        self.assertEqual(
            self.c.request("GET", path.split("/versions")[0] + "/original", raw=True), SAMPLE
        )
        with local_server(self.root) as c:
            r = c.request("GET", url)
            self.assertEqual(len(r["decisions"]), 3)
            self.assertEqual(r["data"]["rows"], 8)
            self.assertEqual(
                next(f for f in r["findings"] if f["id"] == "exact")["status"], "accepted"
            )
            self.assertEqual(len(c.request("GET", path)["runs"]), 2)
            self.assertEqual(
                c.request("POST", url + "/rows", {"filter": {"finding": "exact"}})["total"], 2
            )
            self.assertIn(
                "V1",
                c.request(
                    "POST", url + "/report", {"mode": "standard", "lang": "ru", "format": "md"}
                )["text"],
            )

    def test_actual_masks_overrides_and_zeros(self):
        path = self.load("a,b,c\nNA,0,\nna,,нет\n, ,NULL\n,,\n1,2,-1")
        s = self.c.request("GET", path)["settings"]
        s["global"].update(tokens=["NA", "нет", "NULL"], include=["empty", "space", "token"])
        s["overrides"]["0"] = {**s["global"], "caseSensitive": True}
        url = self.start(path, **s)
        r = self.wait(url)
        m = r["missing"]
        self.assertEqual(m["total"], 10)
        self.assertEqual(m["emptyRows"], 1)
        self.assertEqual(m["distribution"], [1, 0, 2, 2])
        self.assertEqual(m["heat"], [[3, 2, 3], [2, 3, 3], [3, 3, 4]])
        for f, ids in [
            ({"pattern": [0, 2]}, [1]),
            ({"missingAll": [0, 1]}, [3, 4]),
            ({"category": "anyMissing"}, [1, 2, 3, 4]),
            ({"missingCount": 0}, [5]),
            ({"column": 0, "category": "marker", "value": "NA"}, [1]),
            ({"finding": "emptyRows"}, [4]),
            ({"column": 2, "category": "service"}, [5]),
        ]:
            self.assertEqual([x["id"] for x in self.rows(url, **f)["rows"]], ids)
        self.c.request("POST", path + "/plan", {"settings": {}, "revision": 0}, status=409)
        self.assertEqual(self.wait(self.start(path))["missing"]["total"], 6)
        self.assertEqual(self.c.request("GET", url)["missing"]["total"], 10)

    def test_group_modes_normalization_conflicts(self):
        path = self.load(
            "id,store,product\n1,A,milk\n1,A,milk\n1,A,milk\n1,A, Milk \n1,B,milk\n,A,tea\n,A,tea"
        )
        url = self.start(
            path,
            keys=[0, 1],
            constant=[2],
            steps=["profile", "conflict", "key", "normalized", "exact"],
        )
        run = self.wait(url)
        self.assertEqual(
            [
                (m["mode"], m["groups"], m["participants"], m["repeats"], m["excluded"], m["extra"])
                for m in run["matches"]
            ],
            [
                ("conflict", 1, 4, 3, 2, 0),
                ("key", 1, 4, 3, 2, 0),
                ("normalized", 2, 6, 4, 0, 1),
                ("exact", 2, 5, 3, 0, 0),
            ],
        )
        self.assertEqual(self.rows(url, mode="conflict", group=1)["different"], [2])
        self.assertEqual(next(f for f in run["findings"] if f["code"] == "conflict")["total"], 5)
        self.assertEqual(
            [x["id"] for x in self.rows(url, finding="exact", group=6)["rows"]], [6, 7]
        )
        self.assertEqual(self.rows(url, finding="normalized", category="extra")["total"], 4)
        self.assertEqual(
            [x["id"] for x in self.rows(url, column=1, category="distinct")["rows"]], [1, 5]
        )
        self.assertEqual(self.rows(url, column=0, category="distinct")["total"], 1)
        self.assertEqual(self.rows(url, mode="normalized", category="extra")["total"], 4)
        self.assertEqual(self.rows(url, finding="missingKey")["total"], 2)
        self.assertEqual(
            self.c.request("GET", url + "/groups?mode=normalized&extra=true")["total"], 1
        )
        self.assertEqual(
            self.c.request("GET", url + "/groups?mode=exact&offset=1&limit=1")["items"][0]["first"],
            6,
        )
        for test in (
            {"steps": ["profile", "key"]},
            {"keys": [5]},
            {"steps": ["exact"]},
            {"thresholds": {"rare": -1}},
            {"normalize": ["eval"]},
        ):
            self.c.request("POST", path, {"settings": test}, status=422)

    def test_unicode_and_deliberate_choice(self):
        path = self.load("id,text\nNA,é\n,e\u0301\nA,one  two\na,ONE TWO\u200b")
        raw = self.wait(
            self.start(
                path,
                steps=["profile", "normalized"],
                normalize=["trim", "unicode", "spaces", "case", "invisible"],
            )
        )
        self.assertEqual(raw["matches"][0]["groups"], 1)
        url = self.start(
            path,
            steps=["profile", "normalized"],
            normalize=["trim", "unicode", "spaces", "case", "invisible", "missing"],
            **{"global": {"include": ["empty", "token"]}},
        )
        r = self.wait(url)
        self.assertEqual(r["matches"][0]["groups"], 2)
        self.assertEqual(self.rows(url, mode="normalized", group=1)["different"], [0, 1])
        self.assertEqual(self.rows(url, column=0, category="missing")["total"], 2)

    def test_duplicate_whitespace_matches_preparation_without_removing_zero_width(self):
        path = self.load("id,text\nA,\x1c\u0085x\u00a0\nA,x\nA,x\u200b\nB,a\x1f\u0085b\nB,a b")
        for options, counts in [(["trim"], (1, 2)), (["trim", "spaces"], (2, 4))]:
            with self.subTest(options=options):
                run = self.wait(
                    self.start(path, steps=["profile", "normalized"], normalize=options)
                )
                match = run["matches"][0]
                self.assertEqual((match["groups"], match["participants"]), counts)

    def test_orders_example_and_changed_analysis(self):
        source = (Path(__file__).parent / "fixtures" / "quality_sample.csv").read_bytes()
        path = self.load(source)
        rule = {
            "id": "positive",
            "name": "Цена больше нуля",
            "kind": "min",
            "low": 0,
            "exclusive": True,
            "column": 3,
        }
        url = self.start(
            path,
            keys=[1],
            constant=[5],
            rules=[rule],
            steps=["profile", "exact", "normalized", "key", "conflict", "rules"],
        )
        r = self.wait(url)
        self.assertEqual((r["data"]["rows"], r["missing"]["total"]), (16, 3))
        self.assertEqual(r["profiles"][7]["space"], 1)
        self.assertEqual([x["groups"] for x in r["matches"]], [1, 2, 4, 1])
        self.assertEqual(
            [x["id"] for x in self.rows(url, finding="c3_rule_positive")["rows"]], [6, 7]
        )
        self.assertEqual([x["id"] for x in self.rows(url, finding="c2_invalid")["rows"]], [10])
        self.assertEqual([x["id"] for x in self.rows(url, finding="c3_outlier")["rows"]], [6, 7, 9])
        self.assertEqual(
            [x["id"] for x in self.rows(url, mode="conflict", group=1)["rows"]], [1, 4, 12]
        )
        self.assertEqual(self.rows(url, mode="normalized", category="extra")["total"], 2)
        changed = {
            **r["settings"],
            "global": {**r["settings"]["global"], "include": ["empty", "space", "token"]},
        }
        new = self.wait(self.start(path, **changed))
        self.assertEqual(new["missing"]["total"], 5)
        self.assertEqual(self.c.request("GET", url)["missing"]["total"], 3)
        self.assertTrue(next(f for f in new["findings"] if f["code"] == "exact")["repeated"])

    def test_empty_file_and_wide_masks(self):
        for n in (1, 25):
            header = ",".join(f"field_{i}" for i in range(n))
            path = self.load(header + "\n" + ("1," * (n - 1) + "\n" if n > 1 else ""))
            r = self.wait(self.start(path))
            self.assertEqual(r["missing"]["total"], int(n > 1))
            self.assertEqual(len(r["missing"]["heat"]), n)
            self.assertEqual(r["matches"][0]["groups"], 0)

    def test_rules_frequency_sort_and_cross_project(self):
        path = self.load("name,price\nX,1\nY,1\nX,5\nZ,0\nW,100")
        rules = [{"id": "r1", "name": "price", "kind": "range", "low": 1, "high": 5, "column": 1}]
        url = self.start(path, rules=rules)
        r = self.wait(url)
        self.assertEqual(r["rules"][0]["count"], 2)
        rows = self.c.request(
            "POST", url + "/rows", {"filter": {"finding": "c1_rule_r1"}, "sort": 0, "desc": True}
        )
        self.assertEqual([x["id"] for x in rows["rows"]], [4, 5])
        self.assertEqual(
            self.c.request("GET", url + "/frequency?column=0&q=x")["items"][0]["count"], 2
        )
        self.assertEqual(self.rows(url, column=0, value="' OR true --")["total"], 0)
        self.assertEqual(sum(self.rows(url, column=1, bin=i)["total"] for i in range(10)), 5)
        other = self.load(SAMPLE)
        otherkey = other + "/" + url.split("/")[-1]
        self.c.request("GET", otherkey, status=404)
        self.c.request("POST", otherkey + "/rows", {}, status=404)
        self.c.request("POST", otherkey + "/report", {}, status=404)
        self.c.request("GET", url + "/groups?mode=key", status=404)
        self.c.request("GET", url + "/frequency?column=4", status=422)
        self.c.request("POST", url + "/rows", {"sort": 55}, status=422)
        self.c.request("POST", url + "/rows", {"filter": {"finding": "missing-id"}}, status=404)

    def test_cancel_failure_recovery(self):
        path = self.load(SAMPLE)
        started, release = Event(), Event()

        def paused(db, data, settings, progress):
            started.set()
            release.wait(5)
            progress("profile", 50)

        with patch("server.quality.store.calculate", side_effect=paused):
            url = self.start(path)
            self.assertTrue(started.wait(5))
            self.c.request("POST", path, {"settings": {}}, status=409)
            self.c.request("POST", url + "/cancel", {})
            release.set()
            self.wait(url, "cancelled")
        with (
            patch("server.quality.store.calculate", side_effect=OSError("test")),
            self.assertLogs("dail"),
        ):
            self.wait(self.start(path), "error")
        self.assertEqual(self.wait(self.start(path))["data"]["rows"], 8)
        self.assertEqual(len(list((self.root / "audits").glob("*.duckdb"))), 1)
