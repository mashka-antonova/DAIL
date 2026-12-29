"""Independent expected results and failure scenarios for preparation over real CSV uploads."""

import csv
import io
import json
import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from server.projects.catalog import Catalog
from server.projects.import_csv import DEFAULT_LIMITS, make_snapshot
from tests.local_server import local_server
from tests.test_server import SAMPLE


def trim(i):
    return {"kind": "trim_text", "columnId": f"c{i}"}


def rename(i, name):
    return {"kind": "rename_column", "columnId": f"c{i}", "newName": name}


class VersionsTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory(prefix="dail-версии-")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.c = self.enterContext(local_server(self.root))

    def load(self, source=SAMPLE, encoding="utf-8"):
        preview = self.c.upload(source, query="?encoding=" + encoding)
        refs = self.c.confirm(preview, name="Материалы", oneColumn=True)
        self.folder = self.root / "tables" / refs["datasetId"]
        self.project = "/projects/" + refs["projectId"]
        return self.project + "/datasets/" + refs["datasetId"] + "/versions"

    def prepare(self, path, *actions, version=1, status=200, **opts):
        return self.c.request(
            "POST", f"{path}/{version}/previews", {"actions": list(actions), **opts}, status=status
        )

    def publish(self, path, p, version=1, key="confirm-2", status=200):
        return self.c.request(
            "POST", f"{path}/{version}/previews/{p['id']}/apply", {"key": key}, status=status
        )

    def test_batch_rollback_branch_restart_and_events(self):
        d = self.load()
        path = d.removesuffix("/versions")
        p = self.prepare(d, trim(4), rename(4, "Канал"), epoch=0)
        self.assertEqual(
            p["changes"], [{"columnId": "c4", "record": 5, "before": " Касса ", "after": "Касса"}]
        )
        self.assertEqual(p["headers"], [{"columnId": "c4", "before": "channel", "after": "Канал"}])
        self.assertEqual(
            [
                p[k]
                for k in ("changedCells", "changedRows", "newEmpty", "mergedGroups", "mergedValues")
            ],
            [1, 1, 0, 1, 1],
        )
        self.assertEqual(len(self.c.request("GET", d)["versions"]), 1)
        self.assertEqual(self.publish(d, p)["versionId"], 2)
        self.assertEqual(self.c.request("GET", self.project)["datasets"][0]["version"], "V2")
        before = self.c.request("GET", d + "/1/rows")
        after = self.c.request("GET", d + "/2/rows")
        self.assertEqual(after["schema"][4], {"columnId": "c4", "type": "string", "name": "Канал"})
        self.assertEqual(after["rows"][1][2], "0042")
        self.assertEqual(
            [j + 1 for j, row in enumerate(after["rows"]) if row[4] == "Касса"], [1, 5, 6, 8]
        )
        self.assertEqual(before["rows"][4][-1], " Касса ")
        diff = self.c.request("GET", d + "/1/compare/2")
        self.assertEqual(diff["changes"], p["changes"])
        self.assertEqual(diff["headers"], p["headers"])
        self.assertEqual(
            self.c.request("GET", d + "/2/compare/1")["changes"][0]["after"], " Касса "
        )
        self.assertEqual(self.c.request("GET", d + "/1/compare/1")["total"], 0)
        self.c.request("POST", d + "/1/activate", {"epoch": 1})
        self.assertEqual(self.c.request("GET", path + "/original", raw=True), SAMPLE)
        with local_server(self.root) as reopened:
            self.assertEqual(reopened.request("GET", d)["activeVersionId"], 1)
            self.assertEqual(reopened.request("GET", d + "/2/rows"), after)
        p3 = self.prepare(d, rename(0, "Номер"))
        self.assertEqual([p3["changedHeaders"], p3["changedCells"]], [1, 0])
        self.assertEqual(self.publish(d, p3)["versionId"], 3)
        versions = self.c.request("GET", d)["versions"]
        self.assertEqual(
            [(v["versionId"], v["parentId"]) for v in versions], [(3, 1), (2, 1), (1, None)]
        )
        self.assertEqual(self.c.request("GET", d + "/3/rows")["rows"], before["rows"])
        log = self.c.request("GET", self.project + "/events")
        self.assertEqual(
            [e["kind"] for e in log["items"]],
            [
                "apply",
                "preview",
                "propose",
                "rollback",
                "apply",
                "preview",
                "propose",
                "import",
                "create",
            ],
        )
        self.assertEqual(log["items"][4]["version"], "V2")
        self.assertNotIn("confirm-2", str(log))
        self.assertNotIn("Касса", str(log))

    def test_unicode_blanks_merge_and_cell_pagination(self):
        d = self.load(
            'a;b\n"  X  X   "; \nX  X;"\t"\n"\u00a0X  X";\nY;\u001c\n"Z\n";\u200b'.encode()
        )
        p = self.prepare(d, trim(1), trim(0))
        self.assertEqual((p["changedCells"], p["changedRows"], p["newEmpty"]), (6, 5, 3))
        self.assertEqual((p["mergedGroups"], p["mergedValues"]), (2, 5))
        self.assertEqual(p["changes"][0]["after"], "X  X")
        self.assertEqual(
            self.c.request("GET", d + "/1/previews/" + p["id"] + "?limit=2&offset=1")["changes"],
            p["changes"][1:3],
        )
        self.publish(d, p)
        self.assertEqual(self.c.request("GET", d + "/2/rows")["rows"][-1], ["Z", "\u200b"])
        self.assertEqual(self.c.request("GET", d + "/2/compare/1")["newEmpty"], 0)

    def test_large_page_boundary(self):
        d = self.load(b"a,b\n" + b" p,q \n" * 8200)
        p = self.prepare(d, trim(0), trim(1))
        self.assertEqual((p["total"], len(p["changes"])), (16400, 50))
        url = d + "/1/previews/" + p["id"]
        early = self.c.request("GET", url + "?offset=50&limit=2")
        self.assertEqual((early["total"], early["changedRows"]), (16400, 8200))
        self.assertEqual([x["record"] for x in early["changes"]], [26, 26])
        self.assertEqual(self.c.request("GET", url + "?offset=16400")["changes"], [])
        page = self.c.request("GET", d + "/1/previews/" + p["id"] + "?offset=16381&limit=5")
        self.assertEqual(
            [(x["record"], x["columnId"]) for x in page["changes"]],
            [(8191, "c1"), (8192, "c0"), (8192, "c1"), (8193, "c0"), (8193, "c1")],
        )
        self.publish(d, p)
        after = self.c.request("GET", d + "/1/compare/2?offset=16381&limit=5")
        self.assertEqual(after["changes"], page["changes"])
        self.c.request("GET", d + "/1/compare/2?limit=51", status=422)

    def test_sparse_changes_across_different_parquet_group_boundaries(self):
        # Flush the imported CSV at different boundaries than the prepared version.
        with patch("server.projects.import_csv.BATCH_CHARS", 1500):
            d = self.load(b"a,b\n" + b" X,x\n" + b"Z,z\n" * 17000 + b" Y,y \n")
        p = self.prepare(d, trim(0), trim(1))
        url = d + "/1/previews/" + p["id"]
        self.assertEqual(p["total"], 3)
        self.assertEqual([x["record"] for x in p["changes"]], [1, 17002, 17002])
        for offset in range(3):
            page = self.c.request("GET", url + f"?offset={offset}&limit=2")
            self.assertEqual(page["changes"], p["changes"][offset : offset + 2])

    def test_cancel_noop_empty_table_and_validation(self):
        d = self.load()
        for rule, code in [
            (rename(2, " \t"), "empty_header"),
            (rename(1, "channel"), "duplicate_header"),
            (trim(7), "invalid"),
            ({"kind": "delete", "columnId": "c1"}, "invalid"),
            ({"kind": "trim_text", "columnId": "c0", "newName": "x"}, "invalid"),
        ]:
            self.assertEqual(self.prepare(d, rule, status=422)["code"], code)
        self.prepare(d, trim(2), trim(2), status=422)
        self.prepare(d, trim(4), sourceRunId="unknown", status=404)
        p = self.prepare(d, trim(0), rename(4, "channel"))
        self.assertEqual(self.publish(d, p, status=409)["code"], "no_changes")
        p = self.prepare(d, trim(4))
        self.c.request("POST", d + "/1/previews/" + p["id"] + "/cancel", {})
        self.assertEqual(self.publish(d, p, status=409)["code"], "preview_stale")
        self.assertEqual(list((self.root / "previews").glob("*.parquet")), [])
        self.assertEqual(len(self.c.request("GET", d)["versions"]), 1)
        d = self.load(b"a;b\n")
        p = self.prepare(d, trim(0), rename(0, "b"), rename(1, "a"))
        self.assertEqual((p["changedCells"], p["changedHeaders"]), (0, 2))
        self.publish(d, p)
        self.assertEqual(self.c.request("GET", d + "/2/rows")["columns"], ["b", "a"])

    def test_two_tabs_double_click_and_stale_roundtrip(self):
        d = self.load()
        one = self.prepare(d, trim(4))
        other = self.prepare(d, rename(0, "A"))
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(lambda _: self.publish(d, one), range(2)))
        self.assertEqual(results[0], results[1])
        self.publish(d, one, key="different", status=409)
        self.c.request("POST", d + "/1/activate", {"epoch": 0}, status=409)
        self.c.request("POST", d + "/1/activate", {})
        self.assertEqual(self.publish(d, other, status=409)["code"], "preview_stale")
        self.assertEqual(self.prepare(d, trim(4), epoch=0, status=409)["code"], "version_changed")
        self.assertEqual(self.publish(d, one), results[0])
        self.assertEqual(self.c.request("GET", d)["activeVersionId"], 1)
        self.assertEqual(len(self.c.request("GET", d)["versions"]), 2)

    def test_crash_after_moving_expired_preview(self):
        d = self.load()
        self.prepare(d, trim(4))
        p = self.prepare(d, trim(4))
        draft = self.root / "previews" / (p["id"] + ".parquet")
        draft.rename(self.folder / "v2.parquet")
        with Catalog(self.root).connection() as db:
            db.execute("update version_previews set expiresAt='2000' where id=?", (p["id"],))
        with local_server(self.root) as reopened:
            self.assertEqual(reopened.request("GET", d)["activeVersionId"], 1)
        self.assertFalse((self.folder / "v2.parquet").exists())
        self.assertEqual(self.publish(d, self.prepare(d, trim(4)))["versionId"], 2)

    def test_expired_preview_and_foreign_table(self):
        d = self.load()
        p = self.prepare(d, trim(4))
        foreign = self.load()
        self.publish(foreign, p, status=404)
        self.c.request("GET", foreign + "/1/previews/" + p["id"], status=404)
        self.c.request("GET", d + "/0/rows", status=404)
        self.c.request("GET", d + "/1/compare/99", status=404)
        self.c.request(
            "GET", self.project + "/datasets/" + d.split("/")[-2] + "/versions/1/export", status=404
        )
        with Catalog(self.root).connection() as db:
            db.execute("update version_previews set expiresAt='2000' where id=?", (p["id"],))
        self.assertEqual(self.publish(d, p, status=409)["code"], "preview_expired")

    def test_failed_save_and_metadata_rollback(self):
        d = self.load()
        p = self.prepare(d, trim(4))
        catalog = Catalog(self.root)
        with patch.object(Path, "rename", side_effect=OSError("test")):
            self.publish(d, p, status=503)
        self.assertFalse((self.folder / "v2.parquet").exists())
        with catalog.connection() as db:
            db.execute("""create trigger failure before insert on table_versions begin
                         select raise(abort,'test'); end""")
        self.publish(d, p, status=503)
        self.assertFalse((self.folder / "v2.parquet").exists())
        self.assertEqual(self.c.request("GET", d)["activeVersionId"], 1)
        with catalog.connection() as db:
            db.execute("drop trigger failure")
        self.assertEqual(self.publish(d, p)["versionId"], 2)
        self.assertEqual(len(list(self.folder.glob("*.parquet"))), 2)

    def test_export_encoding_delimiter_and_integrity(self):
        d = self.load(
            'id;место\n0001;" Привет; ""пример"" "\n0002;"перенос\nстроки"\n'.encode("cp1251"),
            "windows-1251",
        )
        p = self.prepare(d, trim(1))
        self.publish(d, p)
        for enc in ("windows-1251", "utf-8"):
            raw = self.c.request("GET", d + "/2/export?encoding=" + enc, raw=True)
            rows = list(
                csv.reader(
                    io.StringIO(raw.decode("cp1251" if enc == "windows-1251" else "utf-8-sig")),
                    delimiter=";",
                )
            )
            self.assertEqual(
                rows, [["id", "место"], ["0001", 'Привет; "пример"'], ["0002", "перенос\nстроки"]]
            )
        d = self.load("id,text\n1,😊".encode())
        self.assertEqual(
            self.c.request("GET", d + "/1/export?encoding=windows-1251", status=422)["code"],
            "export_encoding",
        )
        self.c.request("GET", d + "/1/export?encoding=oops", status=422)
        p = self.prepare(d, rename(1, "value"))
        (self.root / "previews" / (p["id"] + ".parquet")).write_bytes(b"broken")
        self.publish(d, p, status=503)
        self.assertEqual(len(self.c.request("GET", d)["versions"]), 1)


class UpgradeTest(unittest.TestCase):
    def test_legacy_catalog_reopens_without_import(self):
        with TemporaryDirectory() as name:
            root = Path(name)
            folder = root / "tables" / "old"
            folder.mkdir(parents=True)
            (folder / "original.csv").write_bytes(SAMPLE)
            meta = make_snapshot(folder, "utf-8", "auto", DEFAULT_LIMITS)
            meta.pop("sample")
            db = sqlite3.connect(root / "projects.sqlite3")
            try:
                db.executescript("""
                    create table projects(id text primary key,name text,description text,createdAt text,updatedAt text);
                    create table datasets(id text primary key,projectId text,name text,createdAt text,metadata text);
                    create table events(id integer primary key,projectId text,datasetId text,kind text,time text,durationMs integer);
                    insert into projects values('proj','Demo','','2026','2026');
                    insert into events values(1,'proj','old','import','2026',15);
                    pragma user_version=1;
                """)
                db.execute(
                    "insert into datasets values('old','proj','old.csv','2026',?)",
                    (json.dumps(meta),),
                )
                db.commit()
            finally:
                db.close()
            with local_server(root) as c:
                d = "/projects/proj/datasets/old/versions"
                self.assertEqual(c.request("GET", d + "/1/rows")["rows"][4][-1], " Касса ")
                self.assertEqual(c.request("GET", d)["epoch"], 0)
                self.assertEqual(
                    c.request("GET", "/projects/proj/events")["items"][0]["version"], "V1"
                )
                p = c.request("POST", d + "/1/previews", {"actions": [trim(4)]})
                c.request("POST", d + "/1/previews/" + p["id"] + "/apply", {"key": "from-legacy"})
            with local_server(root) as c:
                snapshots = list(root.glob("before-III-*.sqlite3"))
                self.assertEqual(len(snapshots), 1)
                backup = sqlite3.connect(snapshots[0])
                try:
                    self.assertEqual(backup.execute("pragma user_version").fetchone()[0], 1)
                    self.assertEqual(backup.execute("select id from datasets").fetchone()[0], "old")
                finally:
                    backup.close()
                self.assertEqual(c.request("GET", d)["activeVersionId"], 2)
                self.assertEqual(c.request("GET", d + "/2/rows")["rows"][4][-1], "Касса")
