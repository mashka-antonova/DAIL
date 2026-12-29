"""Only isolated temporary projects. No access to the user's data directory."""

import sqlite3
import time
import unittest
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from tests.local_server import local_server
from tests.test_server import SAMPLE


class ManagementTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory(prefix="DAIL управление ")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.client = self.enterContext(local_server(self.root))
        self.get = lambda route, **kwargs: self.client.request("GET", route, **kwargs)
        self.post = lambda route, body, **kwargs: self.client.request("POST", route, body, **kwargs)
        refs = self.client.confirm(self.client.upload(SAMPLE), name="Источник", description="Тест")
        self.project = "/projects/" + refs["projectId"]
        self.dataset = refs["datasetId"]
        self.table = self.project + "/datasets/" + self.dataset
        self.original = self.get(self.project)
        self.revision = {"updatedAt": self.original["updatedAt"]}
        self.delete = {**self.revision, "confirm": True}
        self.folder = self.root / "tables" / self.dataset
        self.db = self.enterContext(closing(sqlite3.connect(self.root / "projects.sqlite3")))

    def test_rename_checks_current_revision_and_keeps_table_identifiers(self):
        path = self.project + "/rename"
        for name in ("    ", "a" * 121, "a\nb"):
            self.post(path, {**self.revision, "name": name}, status=422)
        self.post(path, {**self.revision, "name": "  Продажи  "})
        stale = self.post(path, {**self.revision, "name": "Из другой вкладки"}, status=409)
        self.assertEqual(stale["code"], "project_changed")
        with local_server(self.root) as reopened:
            updated = reopened.request("GET", self.project)
            self.assertEqual(updated["datasets"], self.original["datasets"])
            self.assertEqual(updated["description"], "Тест")
            self.assertEqual(updated["name"], "Продажи")
            self.assertEqual(reopened.request("GET", "/projects")[0]["name"], "Продажи")
            self.assertNotEqual(updated["updatedAt"], self.original["updatedAt"])

    def test_requires_confirmation_scope_and_current_project(self):
        project = self.client.confirm(self.client.upload(SAMPLE), name="Отдельный проект")
        other = self.project + "/datasets/" + project["datasetId"]
        self.post(other + "/delete", self.delete, status=404)
        for path in (self.table, self.project):
            self.post(path + "/delete", self.revision, status=422)
            self.post(path + "/delete", {**self.revision, "confirm": False}, status=422)
            self.post(path + "/delete", {**self.revision, "confirm": 1}, status=422)
        self.client.confirm(self.client.upload(SAMPLE, self.project), self.project)
        for path in (self.table, self.project):
            self.post(path + "/delete", self.delete, status=409)
        self.assertEqual(len(self.get(self.project)["datasets"]), 2)
        self.assertEqual(self.get(self.table + "/original", raw=True), SAMPLE)

    def test_clean_table_versions_audit_questions_study_and_dictionary(self):
        v1 = self.table + "/versions/1"
        audit = self.post(v1 + "/audits", {"settings": {}}, status=202)["id"]
        run = v1 + "/audits/" + audit
        for _ in range(200):
            if self.get(run)["state"] == "done":
                break
            time.sleep(0.05)
        else:
            self.fail("Audit timeout")
        self.post(run + "/findings/exact/decisions", {"status": "accepted", "reason": "yes"})
        self.post(v1 + "/investigations", {"mode": "quick", "question": "Сравни каналы"})
        self.post(
            v1 + "/dictionary",
            {"epoch": 0, "columnId": "c0", "revision": 0, "card": {"label": "Номер"}},
        )
        self.post(
            v1 + "/questions",
            {
                "epoch": 0,
                "question": "Сколько строк?",
                "requestId": uuid4().hex,
            },
        )
        previews = v1 + "/previews"
        action = {"actions": [{"kind": "trim_text", "columnId": "c4"}]}
        pending = self.post(previews, action)["id"]
        saved = self.post(previews, action)["id"]
        self.post(previews + "/" + saved + "/apply", {"key": "save-table"})
        self.assertTrue((self.folder / "v2.parquet").exists())
        self.assertTrue((self.root / "audits" / (audit + ".duckdb")).exists())
        # A second table in the same project and a source file outside the
        # application's storage must survive deletion of the selected table.
        original = self.root / "Проба 1.csv"
        original.write_bytes(SAMPLE)
        other = self.client.confirm(self.client.upload(SAMPLE, self.project), self.project)
        updated = self.get(self.project)["updatedAt"]
        result = self.post(self.table + "/delete", {"updatedAt": updated, "confirm": True})
        self.assertFalse(result["cleanupPending"])
        self.assertFalse(self.folder.exists())
        self.assertFalse((self.root / "audits" / (audit + ".duckdb")).exists())
        self.assertFalse((self.root / "previews" / (pending + ".parquet")).exists())
        self.assertEqual(original.read_bytes(), SAMPLE)
        self.get(self.table + "/original", status=404)
        self.get(v1 + "/rows", status=404)
        self.get(run, status=404)
        self.assertEqual(self.get(self.project + "/events")["total"], 2)
        self.assertEqual(self.get("/projects")[0]["tableCount"], 1)
        for table in (
            "quality_runs",
            "quality_decisions",
            "quality_plans",
            "dictionary_entries",
            "questions",
            "studies",
            "study_revisions",
            "table_versions",
            "version_previews",
            "pending_removals",
        ):
            self.assertEqual(
                self.db.execute(f"SELECT count(*) FROM {table}").fetchone()[0], 0, table
            )
        self.assertFalse(self.db.execute("PRAGMA foreign_key_check").fetchall())
        with local_server(self.root) as reopened:
            path = self.project + "/datasets/" + other["datasetId"] + "/original"
            self.assertEqual(reopened.request("GET", path, raw=True), SAMPLE)

    def test_project_deletion_only_registered_paths(self):
        refs = self.client.confirm(self.client.upload(SAMPLE, self.project), self.project)
        other = self.client.confirm(self.client.upload(SAMPLE), name="Другой проект")
        untouched = self.folder / "unregistered.csv"
        untouched.write_bytes(SAMPLE)
        self.post(
            self.project + "/delete",
            {
                "updatedAt": self.get(self.project)["updatedAt"],
                "confirm": True,
            },
        )
        self.get(self.project, status=404)
        self.post(self.project + "/delete", self.delete, status=404)
        self.assertEqual(self.get("/projects")[0]["id"], other["projectId"])
        self.assertEqual(untouched.read_bytes(), SAMPLE)
        self.assertFalse((self.folder / "original.csv").exists())
        self.assertFalse((self.root / "tables" / refs["datasetId"]).exists())
        self.assertFalse(self.db.execute("PRAGMA foreign_key_check").fetchall())
        self.assertEqual(self.db.execute("PRAGMA user_version").fetchone()[0], 2)

    def test_sql_failure_rolls_back_without_touching_files(self):
        self.db.execute("""CREATE TRIGGER reject_delete BEFORE DELETE ON datasets
                        BEGIN SELECT RAISE(ABORT, 'busy'); END""")
        self.post(self.project + "/delete", self.delete, status=503)
        self.assertEqual(self.get(self.project), self.original)
        self.assertEqual(self.get(self.table + "/original", raw=True), SAMPLE)
        self.assertFalse(self.db.execute("SELECT * FROM pending_removals").fetchall())

    def test_locked_file_cleanup_resumes_on_restart(self):
        with patch.object(Path, "unlink", side_effect=PermissionError("busy")):
            result = self.post(self.project + "/delete", self.delete)
            self.assertTrue(result["cleanupPending"])
            self.assertTrue((self.folder / "original.csv").exists())
        self.get(self.project, status=404)
        with local_server(self.root) as reopened:
            self.assertEqual(reopened.request("GET", "/projects"), [])
            self.assertFalse(self.folder.exists())
            self.assertFalse(self.db.execute("SELECT * FROM pending_removals").fetchall())
