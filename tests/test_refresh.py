"""Exercise full re-imports on disposable local projects, never on a user's CSV."""

import json
import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from server.projects.import_csv import digest
from tests.local_server import local_server
from tests.test_versions import rename, trim

OLD = b"key,amount\n001,50\n002,25\n"
NEW = b"amount;key\n30;003\n 25 ;002\n35;004\n"


class RefreshTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.client = self.enterContext(local_server(self.root))
        refs = self.client.confirm(self.client.upload(OLD, filename="old.csv"), name="Продажи")
        self.project = "/projects/" + refs["projectId"]
        self.dataset = refs["datasetId"]
        self.table = self.project + "/datasets/" + self.dataset
        self.base = self.table + "/versions"
        self.path = self.base + "/1/refresh"
        self.folder = self.root / "tables" / self.dataset
        self.source = self.get(self.project)

    def get(self, path, **opts):
        return self.client.request("GET", path, **opts)

    def post(self, path, values, status=200):
        return self.client.request("POST", path, values, status=status)

    def draft(self, content=NEW, epoch=0):
        preview = self.client.upload(content, self.project, filename="новые.csv")
        return {"token": preview["id"], "epoch": epoch}

    def prepare(self, version, action, epoch):
        path = self.base + f"/{version}/previews"
        key = self.post(path, {"actions": [action], "epoch": epoch})["id"]
        return self.post(path + "/" + key + "/apply", {"key": "save"})

    def test_alignment_replacement_history_export_rollback_restart_and_delete(self):
        self.post(
            self.base + "/1/dictionary",
            {"epoch": 0, "columnId": "c0", "revision": 0, "card": {"label": "Номер"}},
        )
        body = self.draft()
        check = self.post(self.path + "/check", body)
        self.assertTrue(check["compatible"] and check["reordered"])
        self.assertEqual(self.get(self.project), self.source)
        self.post(self.path, body, 422)
        self.post(self.path, dict(body, confirm=False), 422)
        self.assertEqual(len(self.get(self.base)["versions"]), 1)
        save = dict(body, confirm=True)
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(lambda _: self.post(self.path, save), range(2)))
        self.assertEqual([x["versionId"] for x in results], [2, 2])
        self.assertEqual(self.get(self.base + "/1/rows")["rows"], [["001", "50"], ["002", "25"]])
        new = self.get(self.base + "/2/rows")
        self.assertEqual(new["rows"], [["003", "30"], ["002", " 25 "], ["004", "35"]])
        self.assertEqual((new["columns"], new["total"]), (["key", "amount"], 3))
        self.assertEqual(self.get(self.table + "/original?version_id=2", raw=True), NEW)
        self.assertEqual(self.get(self.table + "/original", raw=True), OLD)
        self.assertEqual(
            self.get(self.base + "/2/dictionary")["fields"][0]["card"]["label"], "Номер"
        )
        self.assertEqual(
            self.get(self.base + "/1/compare/2", status=409)["code"], "different_sources"
        )
        self.assertEqual(self.prepare(2, trim(1), 1)["versionId"], 3)
        self.assertEqual(self.get(self.base + "/2/compare/3")["changedCells"], 1)
        self.assertEqual(
            self.get(self.base + "/3/compare/1", status=409)["code"], "different_sources"
        )
        self.assertEqual(
            self.get(self.base + "/3/export", raw=True).decode("utf-8-sig").splitlines(),
            ["key;amount", "003;30", "002;25", "004;35"],
        )
        self.assertEqual(self.get(self.table + "/original?version_id=3", raw=True), NEW)
        history = self.get(self.base)["versions"]
        self.assertEqual([v["rows"] for v in history], [3, 3, 2])
        self.assertEqual([v["sourceVersionId"] for v in history], [2, 2, 1])
        events = self.get(self.project + "/events")["items"]
        self.assertEqual([v["source"]["rows"] for v in events if "source" in v], [3, 2])
        self.post(self.base + "/1/activate", {"epoch": 2})
        with local_server(self.root) as reopened:
            self.assertEqual(reopened.request("POST", self.path, save), results[0])
            self.assertEqual(reopened.request("GET", self.base)["activeVersionId"], 1)
            self.assertEqual(reopened.request("GET", self.base + "/2/rows"), new)
        self.assertEqual(self.prepare(1, rename(0, "Номер"), 3)["versionId"], 4)
        self.assertEqual(self.get(self.base + "/1/compare/4")["changedHeaders"], 1)
        # Even similarly named unregistered files must not be deleted.
        sentinel = self.folder / "v3.csv"
        sentinel.write_bytes(b"other")
        self.post(
            self.table + "/delete",
            {"updatedAt": self.get(self.project)["updatedAt"], "confirm": True},
        )
        self.assertEqual(list(self.folder.iterdir()), [sentinel])

    def test_table_name_is_distinct_from_every_source_csv(self):
        revision = {"updatedAt": self.source["updatedAt"]}
        preview = self.post(self.base + "/1/previews", {"actions": [rename(0, "Номер")]})
        self.post(self.table + "/rename", dict(revision, name="   "), 422)
        self.post(self.table + "/rename", dict(revision, name=" Продажи "))
        self.post(self.table + "/rename", dict(revision, name="stale"), 409)
        self.post(self.base + "/1/previews/" + preview["id"] + "/apply", {"key": "stale"}, 409)
        before = self.get(self.project)["datasets"][0]
        self.assertEqual(
            (before["name"], before["fileName"], before["epoch"]), ("Продажи", "old.csv", 1)
        )
        self.assertEqual(self.get(self.table + "/original", raw=True), OLD)
        self.post(self.path, dict(self.draft(epoch=1), confirm=True))
        self.post(
            self.table + "/rename",
            {"name": "Магазин", "updatedAt": self.get(self.project)["updatedAt"]},
        )
        with local_server(self.root) as reopened:
            data = reopened.request("GET", self.project)["datasets"][0]
            self.assertEqual(
                (data["id"], data["name"], data["fileName"]), (self.dataset, "Магазин", "новые.csv")
            )
            versions = reopened.request("GET", self.base)["versions"]
            self.assertEqual([v["fileName"] for v in versions], ["новые.csv", "old.csv"])
        self.client.confirm(
            self.client.upload(OLD, self.project, filename="other.csv"), self.project
        )
        duplicate = {"name": "OTHER.CSV", "updatedAt": self.get(self.project)["updatedAt"]}
        self.post(self.table + "/rename", duplicate, 422)

    def test_invalid_stale_and_unrelated_uploads_are_never_applied(self):
        invalid = self.draft(b"key,total\nx,20")
        match = self.post(self.path + "/check", invalid)
        self.assertEqual((match["missing"], match["extra"]), (["amount"], ["total"]))
        self.assertFalse(match["compatible"])
        self.assertEqual(
            self.post(self.path, dict(invalid, confirm=True), 422)["code"], "refresh_columns"
        )
        unrelated = self.client.upload(NEW)
        self.post(self.path, {"token": unrelated["id"], "epoch": 0, "confirm": True}, 409)
        self.assertEqual(self.get(self.project), self.source)
        stale = self.draft()
        self.prepare(1, rename(0, "Номер"), 0)
        self.post(self.path, dict(stale, confirm=True), 409)
        self.post(self.base + "/1/activate", {"epoch": 1})
        self.post(self.path, dict(stale, confirm=True), 409)
        self.assertEqual(len(self.get(self.base)["versions"]), 2)
        self.post(self.base + "/2/activate", {"epoch": 2})
        body = self.draft(epoch=3)
        self.assertTrue(self.post(self.base + "/2/refresh/check", body)["originalHeaders"])
        self.post(self.base + "/2/refresh", dict(body, confirm=True))
        data = self.get(self.base + "/3/rows")
        self.assertEqual(data["columns"], ["Номер", "amount"])
        self.assertEqual(data["rows"][0], ["003", "30"])

    def test_swapped_headers_are_ambiguous_and_single_column_requires_confirmation(self):
        steps = [rename(0, "amount"), rename(1, "key")]
        path = self.base + "/1/previews"
        token = self.post(path, {"actions": steps, "epoch": 0})["id"]
        self.post(path + "/" + token + "/apply", {"key": "swap"})
        body = self.draft(epoch=1)
        refresh = self.base + "/2/refresh"
        check = self.post(refresh + "/check", body)
        self.assertTrue(check["ambiguous"])
        self.assertFalse(check["compatible"])
        self.assertEqual(
            self.post(refresh, dict(body, confirm=True), 422)["code"], "refresh_columns"
        )
        first = self.client.upload(b"code\n001", self.project)
        refs = self.client.confirm(first, self.project, oneColumn=True)
        base = self.project + "/datasets/" + refs["datasetId"] + "/versions"
        body = dict(self.draft(b"code\n009\n005"), confirm=True)
        self.assertEqual(self.post(base + "/1/refresh", body, 422)["code"], "one_column")
        self.post(base + "/1/refresh", dict(body, oneColumn=True))
        self.assertEqual(self.get(base + "/2/rows")["rows"], [["009"], ["005"]])

    def test_changed_staged_csv_rejected_and_reordering_spans_row_groups(self):
        body = self.draft()
        self.assertTrue(self.post(self.path + "/check", body)["compatible"])
        (self.root / "staging" / body["token"] / "original.csv").write_bytes(OLD)
        self.post(self.path, dict(body, confirm=True), 503)
        self.assertEqual(self.get(self.project), self.source)
        many = b"amount,key\n" + b"15,001\n" * 8192 + b"20,002\n"
        self.post(self.path, dict(self.draft(many), confirm=True))
        page = self.get(self.base + "/2/rows?offset=8191&limit=2")
        self.assertEqual(page["rows"], [["001", "15"], ["002", "20"]])

    def test_same_row_count_cannot_prove_identity_and_failed_writes_roll_back(self):
        body = dict(self.draft(b"key,amount\n005,39\n004,22"), confirm=True)
        move = Path.rename

        def fail_second(path, dest):
            if dest.name == "v2.parquet":
                raise OSError("test")
            return move(path, dest)

        with patch.object(Path, "rename", fail_second):
            self.post(self.path, body, 503)
        self.assertFalse((self.folder / "v2.csv").exists())
        self.assertEqual(self.get(self.project), self.source)
        self.post(self.path, body)
        self.assertEqual(
            self.get(self.base + "/1/compare/2", status=409)["code"], "different_sources"
        )

    def test_interrupted_refresh_removes_only_matching_uncommitted_files(self):
        body = self.draft()
        csv = self.folder / "v2.csv"
        csv.write_bytes(NEW)
        unrelated = self.folder / "v2.parquet"
        unrelated.write_bytes(b"preserve")
        with closing(sqlite3.connect(self.root / "projects.sqlite3")) as db, db:
            hashes = json.dumps({"csv": digest(csv), "parquet": "different"})
            db.execute(
                "INSERT INTO version_previews VALUES(?,?,1,0,'refreshing','',?,NULL,2)",
                (body["token"], self.dataset, hashes),
            )
        with local_server(self.root) as reopened:
            self.assertEqual(reopened.request("GET", self.base)["activeVersionId"], 1)
        self.assertFalse(csv.exists())
        self.assertEqual(unrelated.read_bytes(), b"preserve")
