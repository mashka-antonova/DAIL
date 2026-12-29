"""Cross-version audit history, reproducibility and confirmation of cleared findings."""

import json
import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from server.core.identifiers import new_id, timestamp
from server.projects.catalog import Catalog
from server.projects.import_csv import DEFAULT_LIMITS, make_snapshot
from server.quality.engine import ALGORITHM
from server.quality.plan import Plan
from tests.local_server import local_server

TRIM = {"kind": "trim_text", "columnId": "c0"}


def rename(column, name):
    return {"kind": "rename_column", "columnId": column, "newName": name}


class RecheckTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory(prefix="DAIL recheck ")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def upload(self, client, text):
        refs = client.confirm(client.upload(text.encode()), name="Тест")
        return "/projects/{projectId}/datasets/{datasetId}/versions/".format(**refs)

    def audit(self, client, base, **params):
        payload = {"settings": {}, **params}
        key = client.request("POST", base, payload, status=202)["id"]
        for _ in range(120):
            result = client.request("GET", base + "/" + key)
            if result["state"] not in ("queued", "running"):
                self.assertEqual(result["state"], "done")
                return result
            time.sleep(0.05)
        self.fail("audit timed out")

    @staticmethod
    def apply(client, base, actions, source=None):
        path = base + "1/previews"
        preview = client.request("POST", path, {"actions": actions, "sourceRunId": source})
        return client.request("POST", path + "/" + preview["id"] + "/apply", {"key": new_id()})

    def test_pinned_parent_and_resolution_history_across_restart(self):
        with local_server(self.root) as c:
            base = self.upload(c, "place,code\nA,01\n A ,01\n A ,01\nB,02")
            before, after = base + "1/audits", base + "2/audits"
            settings = {
                "rules": [
                    {
                        "id": "places",
                        "name": "Регион",
                        "column": 0,
                        "kind": "allowed",
                        "values": ["A", "B"],
                    }
                ],
                "question": "Исторический план",
            }
            first = self.audit(c, before, settings=settings)
            original = before + "/" + first["id"]
            c.request("POST", original + "/findings/c0_spaces/decisions", {"status": "confirmed"})
            later = self.audit(c, before, settings={"question": "Иная проверка"})
            c.request("POST", before + "/plan", {"settings": {"question": "Не запущенный план"}})
            self.apply(c, base, [TRIM, rename("c0", "channel")], first["id"])
            history = c.request("GET", after)
            self.assertEqual(history["runs"], [])
            self.assertEqual(history["sourceRun"]["id"], first["id"])
            self.assertEqual(history["settings"], first["settings"])
            c.request("POST", after, {"settings": {}, "sourceRunId": later["id"]}, status=404)
            c.request("POST", after, {"settings": {}, "sourceRunId": first["id"]}, status=409)
            result = self.audit(c, after, settings=history["settings"], sourceRunId=first["id"])
            current = after + "/" + result["id"]
            comparison = result["recheck"]
            self.assertEqual(comparison["id"], first["id"])
            self.assertEqual(result["sourceRunId"], first["id"])
            self.assertEqual(result["data"]["columns"][0], "channel")
            self.assertEqual(result["matches"][0]["participants"], 3)
            self.assertFalse(any(f["repeated"] for f in result["findings"]))
            cleared = {f["id"] for f in comparison["cleared"]}
            self.assertIn("c0_spaces", cleared)
            self.assertIn("c0_rule_places", cleared)
            self.assertNotIn("exact", cleared)
            self.assertEqual(comparison["decisions"], [])
            self.assertTrue(all(f["status"] == "review" for f in comparison["cleared"]))
            # A different version of the same table cannot borrow this run.
            wrong = before + "/" + result["id"]
            c.request("GET", wrong, status=404)
            c.request("POST", wrong + "/cancel", {}, status=404)
            c.request("POST", wrong + "/rows", {}, status=404)
            c.request("POST", wrong + "/report", {}, status=404)
            c.request("POST", wrong + "/findings/exact/decisions", {"status": "review"}, status=404)
            c.request(
                "POST", wrong + "/recheck/c0_spaces/decisions", {"status": "resolved"}, status=404
            )
            c.request(
                "POST", current + "/recheck/exact/decisions", {"status": "resolved"}, status=404
            )
            c.request(
                "POST", current + "/findings/exact/decisions", {"status": "resolved"}, status=422
            )
            action = current + "/recheck/c0_spaces/decisions"
            for status in ("resolved", "review", "resolved"):
                c.request("POST", action, {"status": status, "reason": "ManualOnly"})
            old = c.request("GET", original)
            self.assertEqual(old["data"]["version"], "V1")
            self.assertEqual(old["data"]["columns"][0], "place")
            self.assertEqual(old["decisions"][0]["status"], "confirmed")
            old_rows = c.request("POST", original + "/rows", {"filter": {"finding": "c0_spaces"}})
            self.assertEqual([r["values"][0] for r in old_rows["rows"]], [" A ", " A "])
            changed = self.audit(c, after, settings={"steps": ["profile"]})
            self.assertNotIn("recheck", changed)
            c.request(
                "POST",
                after + "/" + changed["id"] + "/recheck/c0_spaces/decisions",
                {"status": "resolved"},
                status=404,
            )
            self.assertEqual(c.request("GET", before)["settings"]["question"], "Не запущенный план")
            self.assertEqual(c.request("GET", after)["settings"]["steps"], ["profile"])
            c.request("POST", base + "1/activate", {})
            branch = self.apply(c, base, [rename("c1", "other_code")])
            self.assertEqual(branch["versionId"], 3)
            self.assertEqual(c.request("GET", base + "3/audits")["sourceRun"]["id"], later["id"])

        with local_server(self.root) as c:
            latest = c.request("GET", current)
            self.assertEqual(latest["data"]["version"], "V2")
            self.assertEqual(latest["data"]["activeVersionId"], 3)
            self.assertEqual(len(c.request("GET", after)["runs"]), 2)
            self.assertEqual(c.request("GET", base + "3/audits")["runs"], [])
            comparison = latest["recheck"]
            self.assertEqual(
                [e["status"] for e in comparison["decisions"]], ["resolved", "review", "resolved"]
            )
            f = next(f for f in comparison["cleared"] if f["id"] == "c0_spaces")
            self.assertEqual(f["status"], "resolved")
            report = current + "/report"
            md = c.request("POST", report, {"format": "md", "mode": "standard"})["text"]
            self.assertIn("Локальный расчёт по версии V2", md)
            self.assertIn("Исправлено", md)
            self.assertIn(first["id"][:8], md)
            self.assertNotIn("ManualOnly", md)
            detailed = c.request(
                "POST", report, {"mode": "detailed", "comments": True, "lang": "en"}
            )["text"]
            self.assertIn("ManualOnly", detailed)
            self.assertIn("Local computation on V2", detailed)
            public = c.request("POST", report, {"comments": True, "raw": True})["text"]
            for secret in ("ManualOnly", first["id"][:8], "channel"):
                self.assertNotIn(secret, public)

    def test_inapplicable_numeric_checks_and_fewer_eligible_records_do_not_pass(self):
        with local_server(self.root) as c:
            base = self.upload(c, "label,price\n   ,10\nx,20\nx,30\nx,40\nx,500")
            first = self.audit(
                c,
                base + "1/audits",
                settings={
                    "rules": [
                        {
                            "id": "labels",
                            "name": "Label",
                            "kind": "allowed",
                            "column": 0,
                            "values": ["x"],
                        }
                    ]
                },
            )
            self.apply(c, base, [TRIM, rename("c1", "customer_id")])
            current = self.audit(c, base + "2/audits", settings=first["settings"])
            change = current["recheck"]
            reasons = {f["id"]: f["why"] for f in change["unverified"]}
            self.assertEqual(reasons["c1_outlier"], "notChecked")
            self.assertEqual(reasons["c0_rule_labels"], "lessData")
            self.assertIn("c0_space", [f["id"] for f in change["cleared"]])
            self.assertEqual(current["missing"]["total"], 1)
            for fid in reasons:
                c.request(
                    "POST",
                    base + "2/audits/" + current["id"] + "/recheck/" + fid + "/decisions",
                    {"status": "resolved"},
                    status=404,
                )

    def test_sensitive_column_renaming_and_late_parent_audit(self):
        with local_server(self.root) as c:
            base = self.upload(c, "password,amount\nOnlyLocal,3\nOtherLocal,2")
            self.apply(c, base, [rename("c0", "label")])
            self.assertIsNone(c.request("GET", base + "2/audits")["sourceRun"])
            first = self.audit(c, base + "1/audits")
            current = self.audit(c, base + "2/audits")
            self.assertEqual(current["sourceRunId"], first["id"])
            path = base + "2/audits/" + current["id"] + "/report"
            doc = c.request("POST", path, {"mode": "detailed", "raw": True, "records": [1, 2]})[
                "text"
            ]
            self.assertNotIn("OnlyLocal", doc)
            self.assertNotIn("OtherLocal", doc)
            c.request(
                "POST", path, {"mode": "detailed", "raw": True, "distribution": 0}, status=422
            )

    def test_older_check_remains_readable_and_does_not_confirm_a_false_fix(self):
        with local_server(self.root) as c:
            base = self.upload(c, "place,date\n A,25/12/2026\nA,25/12/2026")
            before, after = base + "1/audits", base + "2/audits"
            settings = {
                "steps": ["profile", "normalized", "rules"],
                "normalize": ["trim"],
                "rules": [
                    {
                        "id": "mdy",
                        "column": 1,
                        "kind": "format",
                        "expected": "MM/DD/YYYY",
                        "name": "Date",
                    }
                ],
            }
            first = self.audit(c, before, settings=settings)
            source = first["id"]
            original = before + "/" + source
            c.request("POST", original + "/findings/normalized/decisions", {"status": "confirmed"})
        # Simulate the stored result before individual check revisions were recorded.
        with Catalog(self.root).connection() as db:
            raw = db.execute("SELECT result FROM quality_runs WHERE id=?", (source,)).fetchone()
            saved = json.loads(raw[0])
            for f in saved["findings"]:
                f.pop("checkRevision", None)
            db.execute("UPDATE quality_runs SET result=? WHERE id=?", (json.dumps(saved), source))
        with local_server(self.root) as c:
            old = c.request("GET", original)
            previous = {f["id"]: f for f in old["findings"]}
            self.assertEqual(previous["normalized"]["status"], "confirmed")
            same = self.audit(c, before, settings=settings)
            repeated = {f["id"] for f in same["findings"] if f["repeated"]}
            self.assertIn("c0_spaces", repeated)
            self.assertTrue({"normalized", "c1_rule_mdy"}.isdisjoint(repeated))
            self.apply(c, base, [TRIM], source)
            result = self.audit(c, after, settings=old["settings"], sourceRunId=source)
            comparison = result["recheck"]
            changed = {f["id"] for f in comparison["unverified"] if f["why"] == "methodChanged"}
            self.assertEqual(changed, {"normalized", "c1_rule_mdy"})
            self.assertIn("c0_spaces", {f["id"] for f in comparison["cleared"]})
            self.assertEqual(c.request("GET", original)["findings"], old["findings"])

    def test_previous_schema_keeps_audits_and_decisions_on_v1(self):
        catalog = Catalog(self.root)
        key = new_id()
        tmp = catalog.staging / key
        tmp.mkdir()
        (tmp / "original.csv").write_bytes(b"label,id\n A,001\nA,002")
        meta = make_snapshot(tmp, "utf-8", "auto", DEFAULT_LIMITS)
        catalog.keep(key, tmp, None, {**meta, "name": "old.csv", "durationMs": 0})
        ref = catalog.confirm(key, None, None, "Legacy", "", False)
        base = "/projects/{projectId}/datasets/{datasetId}/versions/1/audits".format(**ref)
        old_id = new_id()
        with catalog.connection() as db:
            db.executescript("""
            CREATE TABLE quality_plans(dataset TEXT, revision INTEGER, stamp TEXT, settings TEXT,
                                      PRIMARY KEY(dataset,revision));
            CREATE TABLE quality_runs(id TEXT PRIMARY KEY, dataset TEXT, revision INTEGER, time TEXT,
                state TEXT,progress INTEGER,phase TEXT,durationMs INTEGER,algorithm TEXT,result TEXT,error TEXT);
            CREATE TABLE quality_decisions(id INTEGER PRIMARY KEY,runId TEXT,findingId TEXT,status TEXT,
                                          comment TEXT,reason TEXT,time TEXT);
            """)
            db.execute(
                "INSERT INTO quality_plans VALUES(?,1,?,?)",
                (key, timestamp(), json.dumps(Plan().validated(2))),
            )
            old = {
                "findings": [
                    {"id": "c0_spaces", "code": "spaces", "columns": [0], "count": 1, "total": 2}
                ]
            }
            db.execute(
                "INSERT INTO quality_runs VALUES(?,?,1,?,'done',100,'save',9,?,?,NULL)",
                (old_id, key, timestamp(), ALGORITHM, json.dumps(old)),
            )
            db.execute(
                "INSERT INTO quality_decisions VALUES(1,?,'c0_spaces','accepted','','',?)",
                (old_id, timestamp()),
            )
        with local_server(self.root) as c:
            result = c.request("GET", base + "/" + old_id)
            self.assertEqual(result["versionId"], 1)
            self.assertEqual(result["findings"][0]["status"], "accepted")
            again = self.audit(c, base)
            f = next(f for f in again["findings"] if f["id"] == "c0_spaces")
            self.assertEqual(f["previous"]["status"], "accepted")
