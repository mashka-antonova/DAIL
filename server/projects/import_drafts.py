"""Restartable multi-file imports. Only immutable, accepted previews are reusable."""

import json
import re
import time
from datetime import UTC, datetime
from uuid import uuid4

from fastapi import APIRouter
from pydantic import Field

from server.core.contracts import Strict
from server.core.errors import Problem
from server.projects.import_csv import PREVIEW_SIZE, clean_preview, digest, read_page

DAY = 24 * 60 * 60


class Destination(Strict):
    target: str = Field(default="", max_length=32)
    name: str = Field(default="", max_length=120)
    description: str = Field(default="", max_length=2000)


class Batch(Destination):
    scope: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    files: list[str] = Field(min_length=2)


class Drop(Strict):
    slot: int = Field(ge=0)
    token: str | None = None


def deadline(seconds):
    return datetime.fromtimestamp(seconds, UTC).isoformat()


class ImportDrafts:
    def __init__(self, catalog):
        self.catalog = catalog
        with catalog.connection() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS import_drafts (
                    id TEXT PRIMARY KEY, expires REAL NOT NULL, scope TEXT, target TEXT,
                    name TEXT NOT NULL, description TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS import_files (
                    batch TEXT NOT NULL REFERENCES import_drafts ON DELETE CASCADE,
                    slot INTEGER NOT NULL, name TEXT NOT NULL, token TEXT UNIQUE, metadata TEXT,
                    saved TEXT REFERENCES datasets ON DELETE CASCADE, PRIMARY KEY(batch, slot)
                );
                CREATE TABLE IF NOT EXISTS import_cleanup (token TEXT PRIMARY KEY);
            """)
            # A process killed between directory rename and SQL commit leaves the
            # queue receipt in staging, while the actual files are in tables.
            db.execute("BEGIN IMMEDIATE")
            rows = db.execute("""SELECT token,metadata FROM import_files WHERE token IS NOT NULL
                              AND NOT EXISTS (SELECT 1 FROM datasets WHERE id=token)""")
            for token, raw in rows:
                try:
                    folder = self._folder(token)
                    if folder.exists():
                        continue
                    moved = self._folder(token, moved=True)
                    if (
                        moved.is_dir()
                        and {p.name for p in moved.iterdir()} == {"original.csv", "v1.parquet"}
                        and self._intact(moved, json.loads(raw))
                    ):
                        moved.rename(folder)
                except (OSError, Problem):
                    # A locked file must not prevent unrelated projects from opening.
                    continue

    def _folder(self, token, *, moved=False):
        if not re.fullmatch(r"[a-f0-9]{32}", token):
            raise Problem("storage", 503)
        root = self.catalog.tables if moved else self.catalog.staging
        path = root / token
        for item in (root, path, path / "original.csv", path / "v1.parquet"):
            if item.is_symlink() or item.is_junction():
                raise Problem("storage", 503)
        return path

    @staticmethod
    def _intact(folder, meta):
        source, snapshot = folder / "original.csv", folder / "v1.parquet"
        return (
            source.is_file()
            and snapshot.is_file()
            and digest(source) == meta["sha256"]
            and digest(snapshot) == meta["snapshotSha256"]
        )

    @staticmethod
    def _batch(db, key):
        row = db.execute("SELECT * FROM import_drafts WHERE id=?", (key,)).fetchone()
        if not row or row["expires"] <= time.time():
            raise Problem("expired", 409)
        return row

    @staticmethod
    def _slot(db, key, slot, previous):
        row = db.execute(
            "SELECT * FROM import_files WHERE batch=? AND slot=?", (key, slot)
        ).fetchone()
        if not row or row["saved"] or row["token"] != previous:
            raise Problem("project_changed", 409)
        return row

    def begin(self, body):
        if body.scope and body.target != body.scope:
            raise Problem("project_missing", 404)
        if any(
            not name or len(name) > 255 or any(c in "/\\:" or ord(c) < 32 for c in name)
            for name in body.files
        ):
            raise Problem("filename")
        key, expires = uuid4().hex, time.time() + DAY
        with self.catalog.lock, self.catalog.connection() as db:
            if body.target:
                self.catalog.project_row(db, body.target)
            db.execute(
                "INSERT INTO import_drafts VALUES (?,?,?,?,?,?)",
                (key, expires, body.scope, body.target or None, body.name, body.description),
            )
            db.executemany(
                "INSERT INTO import_files(batch,slot,name) VALUES (?,?,?)",
                ((key, i, name) for i, name in enumerate(body.files)),
            )
        return {"id": key, "expiresAt": deadline(expires)}

    def settings(self, key, body):
        with self.catalog.lock, self.catalog.connection() as db:
            batch = self._batch(db, key)
            if (
                batch["scope"]
                or db.execute(
                    "SELECT 1 FROM import_files WHERE batch=? AND saved IS NOT NULL", (key,)
                ).fetchone()
            ):
                raise Problem("project_changed", 409)
            if body.target:
                self.catalog.project_row(db, body.target)
            db.execute(
                "UPDATE import_drafts SET target=?,name=?,description=? WHERE id=?",
                (body.target or None, body.name, body.description, key),
            )
        return {"updated": True}

    def summaries(self):
        with self.catalog.connection() as db:
            rows = db.execute(
                """
                SELECT b.id,b.expires,b.target,coalesce(p.name,b.name) AS name,
                       count(*) AS total,count(f.saved) AS saved,count(f.token) AS ready,
                       (SELECT name FROM import_files WHERE batch=b.id AND saved IS NULL
                        ORDER BY slot LIMIT 1) AS firstFile
                FROM import_drafts b JOIN import_files f ON b.id=f.batch
                LEFT JOIN projects p ON p.id=b.target WHERE b.expires>?
                GROUP BY b.id HAVING count(f.saved)<count(*) ORDER BY b.expires DESC
            """,
                (time.time(),),
            )
            return [
                {
                    "id": r["id"],
                    "target": r["target"],
                    "name": r["name"],
                    "expiresAt": deadline(r["expires"]),
                    "total": r["total"],
                    "ready": r["ready"],
                    "saved": r["saved"],
                    "firstFile": r["firstFile"],
                }
                for r in rows
            ]

    def resume(self, key):
        with self.catalog.lock, self.catalog.connection() as db:
            batch = self._batch(db, key)
            items = []
            for row in db.execute("SELECT * FROM import_files WHERE batch=? ORDER BY slot", (key,)):
                entry = {"slot": row["slot"], "name": row["name"]}
                if row["saved"]:
                    entry["saved"] = {"projectId": batch["target"], "datasetId": row["saved"]}
                elif row["token"]:
                    folder = self._folder(row["token"])
                    meta = json.loads(row["metadata"])
                    if self._intact(folder, meta):
                        entry["preview"] = {
                            **meta,
                            "id": row["token"],
                            "sample": read_page(folder / "v1.parquet", 0, PREVIEW_SIZE),
                        }
                    else:
                        self._clean(row["token"], db)
                        db.execute(
                            "UPDATE import_files SET token=NULL,metadata=NULL WHERE token=?",
                            (row["token"],),
                        )
                items.append(entry)
            return {
                "id": key,
                "expiresAt": deadline(batch["expires"]),
                "items": items,
                "scope": batch["scope"],
                "target": batch["target"] or "",
                "name": batch["name"],
                "description": batch["description"],
            }

    def validate(self, key, slot, previous, scope, name):
        with self.catalog.lock, self.catalog.connection() as db:
            batch = self._batch(db, key)
            row = self._slot(db, key, slot, previous)
            if batch["scope"] != scope or row["name"] != name:
                raise Problem("invalid")
            if previous:
                source = self._folder(previous) / "original.csv"
                if (
                    not source.is_file()
                    or source.stat().st_size != json.loads(row["metadata"])["bytes"]
                ):
                    raise Problem("preview_stale", 409)
                return source

    def accept(self, key, slot, previous, scope, token, meta):
        # A re-read replaces the previous copy only after successful parsing.
        with self.catalog.lock:
            self.validate(key, slot, previous, scope, meta["name"])
            with self.catalog.connection() as db:
                if previous:
                    old = self._slot(db, key, slot, previous)
                    if json.loads(old["metadata"])["sha256"] != meta["sha256"]:
                        raise Problem("preview_stale", 409)
                db.execute(
                    "UPDATE import_files SET token=?,metadata=? WHERE batch=? AND slot=?",
                    (token, json.dumps(meta, ensure_ascii=False), key, slot),
                )
            if previous:
                self._clean(previous)

    def lookup(self, token):
        with self.catalog.connection() as db:
            row = db.execute(
                "SELECT batch,metadata FROM import_files WHERE token=?", (token,)
            ).fetchone()
            if row:
                batch = self._batch(db, row["batch"])
                folder, meta = self._folder(token), json.loads(row["metadata"])
                if not self._intact(folder, meta):
                    raise Problem("preview_stale", 409)
                return (
                    folder,
                    batch["scope"],
                    meta,
                    time.monotonic() + batch["expires"] - time.time(),
                )

    @staticmethod
    def committed(db, token, project):
        # The receipt, new project (if needed) and remaining queue commit together.
        row = db.execute("SELECT batch FROM import_files WHERE token=?", (token,)).fetchone()
        if row:
            key = row["batch"]
            batch = ImportDrafts._batch(db, key)
            if batch["target"] and project != batch["target"]:
                raise Problem("project_changed", 409)
            db.execute("UPDATE import_drafts SET target=? WHERE id=?", (project, key))
            db.execute(
                "UPDATE import_files SET token=NULL,metadata=NULL,saved=? WHERE token=?",
                (token, token),
            )
            ImportDrafts._finish(db, key)

    @staticmethod
    def _finish(db, key):
        db.execute(
            """DELETE FROM import_drafts WHERE id=? AND NOT EXISTS
                      (SELECT 1 FROM import_files WHERE batch=? AND saved IS NULL)""",
            (key, key),
        )

    def _clean(self, token, db=None):
        try:
            clean_preview(self._folder(token))
        except (OSError, Problem):
            # Keep only a generated ID and retry locked files on the next sweep.
            query = "INSERT OR IGNORE INTO import_cleanup VALUES (?)"
            if db is not None:
                db.execute(query, (token,))
            else:
                with self.catalog.connection() as conn:
                    conn.execute(query, (token,))
            return False
        return True

    def drop(self, key, body):
        with self.catalog.lock:
            with self.catalog.connection() as db:
                self._batch(db, key)
                self._slot(db, key, body.slot, body.token)
                db.execute("DELETE FROM import_files WHERE batch=? AND slot=?", (key, body.slot))
                self._finish(db, key)
            return {
                "removed": True,
                "cleanupPending": bool(body.token and not self._clean(body.token)),
            }

    def delete(self, key):
        with self.catalog.lock:
            with self.catalog.connection() as db:
                tokens = [
                    r[0]
                    for r in db.execute(
                        "SELECT token FROM import_files WHERE batch=? AND token IS NOT NULL", (key,)
                    )
                ]
                db.execute("DELETE FROM import_drafts WHERE id=?", (key,))
            return {"removed": True, "cleanupPending": not all([self._clean(t) for t in tokens])}

    def expire(self):
        with self.catalog.lock, self.catalog.connection() as db:
            keys = db.execute(
                """SELECT id FROM import_drafts WHERE expires<=? OR
                               (target IS NOT NULL AND target NOT IN (SELECT id FROM projects))""",
                (time.time(),),
            ).fetchall()
            pending = False
            for (key,) in keys:
                pending |= self.delete(key)["cleanupPending"]
            for (token,) in db.execute("SELECT token FROM import_cleanup").fetchall():
                if self._clean(token, db):
                    db.execute("DELETE FROM import_cleanup WHERE token=?", (token,))
                else:
                    pending = True
            return pending


def router(service):
    routes = APIRouter(prefix="/api/v1/import-drafts")
    routes.add_api_route("", service.summaries, methods=["GET"])
    routes.add_api_route("/{key}", service.resume, methods=["GET"])
    routes.add_api_route("/{key}/delete", service.delete, methods=["POST"])

    @routes.post("")
    def begin(body: Batch):
        return service.begin(body)

    @routes.post("/{key}/settings")
    def settings(key: str, body: Destination):
        return service.settings(key, body)

    @routes.post("/{key}/drop")
    def drop(key: str, body: Drop):
        return service.drop(key, body)

    return routes
