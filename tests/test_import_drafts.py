"""Use real restarts and isolated project directories, never a user's files."""

import sqlite3
import time
import unittest
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from tests.local_server import local_server

ROOT = "/import-drafts"
CSV = b"key,amount\n001,23\n002,30\n"
FILES = ["Январь.csv", "Январь.csv", "Февраль.csv"]


class ImportDraftTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))

    def begin(self, client, **fields):
        result = client.request("POST", ROOT, {"files": FILES, **fields})
        self.path = ROOT + "/" + result["id"]
        self.query = "?batch=" + result["id"] + "&slot="
        return result

    def upload(self, client, slot=0, **options):
        return client.upload(CSV, filename=FILES[slot], query=self.query + str(slot), **options)

    def test_partial_batch_can_resume_twice_and_never_redirect_saved_rows(self):
        with local_server(self.root) as client:
            batch = self.begin(client)
            a = self.upload(client)
            b = self.upload(client, 1)
            client.request(
                "POST", self.path + "/settings", {"name": "Заказы", "description": "Сравнение"}
            )
        with local_server(self.root) as client:
            self.assertEqual(client.request("GET", "/projects"), [])
            (summary,) = client.request("GET", ROOT)
            self.assertEqual((summary["ready"], summary["saved"], summary["total"]), (2, 0, 3))
            self.assertEqual(summary["expiresAt"], batch["expiresAt"])
            data = client.request("GET", self.path)
            self.assertEqual((data["name"], data["description"]), ("Заказы", "Сравнение"))
            self.assertEqual(data["items"][0]["preview"], a)
            self.assertEqual(data["items"][1]["preview"], b)
            self.assertEqual(data["items"][2], {"slot": 2, "name": FILES[2]})
            saved = client.confirm(a, name="Заказы")
        with local_server(self.root) as client:
            data = client.request("GET", self.path)
            self.assertEqual(data["items"][0]["saved"], saved)
            self.assertEqual(data["target"], saved["projectId"])
            self.assertEqual(client.confirm(a, name="Повтор"), saved)
            client.confirm(b, name="Другой проект", status=409)
            client.request("POST", self.path + "/settings", {"name": "Изменение"}, status=409)
            client.request("POST", self.path + "/drop", {"slot": 0}, status=409)
            client.confirm(b, projectId=data["target"])
            client.confirm(self.upload(client, 2), projectId=data["target"])
            self.assertEqual(client.request("GET", ROOT), [])
            self.assertEqual([p["tableCount"] for p in client.request("GET", "/projects")], [3])
            self.assertEqual(list((self.root / "staging").iterdir()), [])

    def test_expiry_not_extended_by_restore(self):
        with local_server(self.root) as client:
            self.begin(client)
            a = self.upload(client)
            with closing(sqlite3.connect(self.root / "projects.sqlite3")) as db:
                seconds = (
                    db.execute("SELECT expires FROM import_drafts").fetchone()[0] - time.time()
                )
                self.assertTrue(86390 < seconds <= 86400)
                db.execute("UPDATE import_drafts SET expires=0")
                db.commit()
            client.request("GET", self.path, status=409)
            client.confirm(a, name="Не сохранять", status=409)
        with local_server(self.root) as client:
            self.assertEqual(client.request("GET", ROOT), [])
            self.assertFalse(any((self.root / "staging").iterdir()))
            self.assertEqual(client.request("GET", "/projects"), [])

    def test_move_before_commit_is_recovered_without_publishing(self):
        with local_server(self.root) as client:
            self.begin(client)
            a = self.upload(client)
        staging = self.root / "staging" / a["id"]
        staging.rename(self.root / "tables" / a["id"])
        with local_server(self.root) as client:
            self.assertEqual(client.request("GET", "/projects"), [])
            self.assertEqual(client.request("GET", self.path)["items"][0]["preview"], a)
            self.assertTrue(staging.is_dir())
            client.confirm(a, name="Сохранить сейчас")
            self.assertFalse(staging.exists())

    def test_changed_files_are_not_published_and_locked_files_are_retried(self):
        with local_server(self.root) as client:
            self.begin(client)
            a = self.upload(client)
            self.upload(client, 1)
            (self.root / "staging" / a["id"] / "original.csv").write_bytes(b"x" * len(CSV))
            client.confirm(a, name="Не сохранять", status=409)
            self.assertNotIn("preview", client.request("GET", self.path)["items"][0])
            with patch(
                "server.projects.import_drafts.clean_preview", side_effect=PermissionError("busy")
            ):
                response = client.request("POST", self.path + "/delete", {})
                self.assertTrue(response["cleanupPending"])
            self.assertEqual(client.request("GET", ROOT), [])
        with local_server(self.root) as client:
            self.assertFalse(any((self.root / "staging").iterdir()))
            self.assertEqual(client.request("GET", "/projects"), [])

    def test_drop_cancel_and_missing_preview_leave_original_and_saved_table_alone(self):
        original = self.root / "copy.csv"
        original.write_bytes(CSV)
        with local_server(self.root) as client:
            self.begin(client)
            a, b, c = [self.upload(client, i) for i in range(3)]
            saved = client.confirm(a, name="A")
            client.request("POST", self.path + "/drop", {"slot": 1, "token": c["id"]}, status=409)
            client.request("POST", self.path + "/drop", {"slot": 1, "token": b["id"]})
            client.confirm(b, projectId=saved["projectId"], status=409)
            folder = self.root / "staging" / c["id"]
            (folder / "v1.parquet").unlink()
            files = client.request("GET", self.path)["items"]
            self.assertEqual(files[-1], {"slot": 2, "name": FILES[2]})
            self.upload(client, 2)
            client.request("POST", self.path + "/delete", {})
            client.request("POST", self.path + "/delete", {})
            self.upload(client, 2, status=409)
            self.assertEqual(client.request("GET", ROOT), [])
            self.assertFalse(any((self.root / "staging").iterdir()))
            self.assertEqual(original.read_bytes(), CSV)
            self.assertEqual([p["tableCount"] for p in client.request("GET", "/projects")], [1])

    def test_reparse_uses_only_previous_slot_and_preserves_receipt_on_invalid_format(self):
        with local_server(self.root) as client:
            self.begin(client)
            a = self.upload(client)
        with local_server(self.root) as client:

            def reparse(slot, settings, status=200):
                query = self.query + str(slot) + "&previous=" + a["id"] + settings
                return client.upload(b"", query=query, filename=FILES[slot], status=status)

            reparse(1, "", 409)
            reparse(0, "&encoding=bad", 422)
            self.assertEqual(client.request("GET", self.path)["items"][0]["preview"], a)
            other = reparse(0, "&delimiter=%3B")
            self.assertTrue(other["singleColumn"])
            self.assertEqual(other["sha256"], a["sha256"])
            self.assertFalse((self.root / "staging" / a["id"]).exists())
            client.confirm(a, name="Первый", status=409)
            reparse(0, "", 409)
            client.confirm(other, name="Старый", status=422)
            client.confirm(other, name="Новый", oneColumn=True)

    def test_scoped_draft_deleted_with_project(self):
        with local_server(self.root) as client:
            project = client.request("POST", "/projects", {"name": "Проверка"}, status=201)[
                "projectId"
            ]
            scope = "/projects/" + project
            self.begin(client, scope=project, target=project)
            self.upload(client, status=422)
            a = self.upload(client, scope=scope)
            client.confirm(a, name="Неправильный проект", status=404)
            revision = client.request("GET", scope)["updatedAt"]
            client.request("POST", scope + "/delete", {"confirm": True, "updatedAt": revision})
            self.assertEqual(client.request("GET", ROOT), [])
            self.assertFalse(any((self.root / "staging").iterdir()))
