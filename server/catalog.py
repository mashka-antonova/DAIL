"""SQLite owns project membership. File paths only use application-generated IDs."""

import json
import sqlite3
import time
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from threading import RLock
from uuid import uuid4

from .import_csv import Problem


def timestamp() -> str:
    return datetime.now(UTC).isoformat(timespec="microseconds")


def new_id() -> str:
    return uuid4().hex


def clean_preview(folder: Path):
    # Only the two files created by the importer, never the source selected in Windows.
    for name in ("original.csv", "v1.parquet"):
        (folder / name).unlink(missing_ok=True)
    if folder.exists():
        folder.rmdir()


@dataclass(frozen=True)
class Draft:
    folder: Path
    project_id: str | None
    meta: dict
    expires: float


class Catalog:
    def __init__(self, root: Path):
        self.staging = root / "staging"
        self.tables = root / "tables"
        self.path = root / "projects.sqlite3"
        self.lock = RLock()
        self.pending: dict[str, Draft] = {}
        for folder in (self.staging, self.tables):
            folder.mkdir(parents=True, exist_ok=True)
        with self.connection() as db:
            if db.execute("PRAGMA user_version").fetchone()[0] > 1:
                raise RuntimeError("Newer DAIL catalog. Start the newer application.")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL,
                    createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS datasets (
                    id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id),
                    name TEXT NOT NULL, createdAt TEXT NOT NULL, metadata TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS datasets_by_project ON datasets(projectId, createdAt);
                CREATE TABLE IF NOT EXISTS events (
                    id INTEGER PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id),
                    datasetId TEXT REFERENCES datasets(id), kind TEXT NOT NULL,
                    time TEXT NOT NULL, durationMs INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS events_by_project ON events(projectId, id);
                PRAGMA user_version = 1;
            """)

    @contextmanager
    def connection(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        try:
            with db:
                yield db
        finally:
            db.close()

    def keep(self, token: str, folder: Path, project_id: str | None, meta: dict):
        with self.lock:
            self.pending[token] = Draft(folder, project_id, meta, time.monotonic() + 1800)

    def discard(self, token: str):
        with self.lock:
            draft = self.pending.pop(token, None)
            if draft:
                clean_preview(draft.folder)

    def expire(self, close=False):
        with self.lock:
            for token, draft in list(self.pending.items()):
                if close or draft.expires <= time.monotonic():
                    try:
                        self.discard(token)
                    except OSError:
                        # Windows may temporarily hold an open handle. Retry on the next pass.
                        self.pending[token] = draft
        # An interrupted upload may have stopped before it was registered in memory.
        for folder in self.staging.iterdir():
            try:
                if (
                    len(folder.name) == 32
                    and all(c in "0123456789abcdef" for c in folder.name)
                    and not folder.is_symlink()
                    and not folder.is_junction()
                    and folder.is_dir()
                    and time.time() - folder.stat().st_mtime > 24 * 3600
                ):
                    clean_preview(folder)
            except OSError:
                # Another request may already have published or discarded this draft.
                continue

    @staticmethod
    def _create(db, name: str, description: str):
        project_id = new_id()
        now = timestamp()
        db.execute(
            "INSERT INTO projects VALUES (?, ?, ?, ?, ?)", (project_id, name, description, now, now)
        )
        db.execute(
            "INSERT INTO events(projectId,kind,time,durationMs) VALUES (?, 'create', ?, 0)",
            (project_id, now),
        )
        return project_id

    def create(self, name: str, description: str):
        with self.connection() as db:
            return self._create(db, name, description)

    def list_projects(self):
        with self.connection() as db:
            return [
                dict(row)
                for row in db.execute("""
                SELECT p.*, COUNT(d.id) AS tableCount FROM projects p
                LEFT JOIN datasets d ON d.projectId = p.id GROUP BY p.id
                ORDER BY p.updatedAt DESC, p.rowid DESC
            """)
            ]

    @staticmethod
    def _project(db, project_id):
        row = db.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
        if not row:
            raise Problem("project_missing", 404)
        return dict(row)

    def project(self, project_id: str):
        with self.connection() as db:
            project = self._project(db, project_id)
            records = db.execute(
                "SELECT * FROM datasets WHERE projectId=? ORDER BY createdAt DESC", (project_id,)
            )
            return {**project, "datasets": [dataset_info(dict(r)) for r in records]}

    def events(
        self, project_id: str, dataset_id: str | None, actor: str | None, offset: int, limit: int
    ):
        # All events in iteration I are successful, local user actions.
        with self.connection() as db:
            self._project(db, project_id)
            if (
                dataset_id
                and not db.execute(
                    "SELECT 1 FROM datasets WHERE projectId=? AND id=?", (project_id, dataset_id)
                ).fetchone()
            ):
                raise Problem("table_missing", 404)
            where = " WHERE projectId=? AND (? IS NULL OR datasetId=?) AND (? IS NULL OR ?='user')"
            args = (project_id, dataset_id, dataset_id, actor, actor)
            count = db.execute("SELECT COUNT(*) FROM events" + where, args).fetchone()[0]
            events = db.execute(
                "SELECT * FROM events" + where + " ORDER BY id DESC LIMIT ? OFFSET ?",
                (*args, limit, offset),
            )
            items = [
                {
                    **dict(row),
                    "actor": "user",
                    "status": "ok",
                    "tool": "import_csv" if row["datasetId"] else "create_project",
                    "version": "V1" if row["datasetId"] else None,
                }
                for row in events
            ]
            return {"items": items, "total": count, "offset": offset}

    def dataset(self, project_id: str, dataset_id: str):
        with self.connection() as db:
            row = db.execute(
                "SELECT * FROM datasets WHERE id=? AND projectId=?", (dataset_id, project_id)
            ).fetchone()
            if not row:
                raise Problem("table_missing", 404)
            return dataset_info(dict(row))

    def confirm(
        self,
        token: str,
        scope: str | None,
        project_id: str | None,
        name: str,
        description: str,
        one_column: bool,
    ):
        """Publish the files and project/event records together. Retry returns the first result."""
        with self.lock:
            if scope is not None and project_id != scope:
                raise Problem("project_missing", 404)
            draft = self.pending.get(token)
            if not draft:
                with self.connection() as db:
                    saved = db.execute(
                        "SELECT projectId FROM datasets WHERE id=?", (token,)
                    ).fetchone()
                if saved and (not project_id or project_id == saved[0]):
                    return {"projectId": saved[0], "datasetId": token}
                raise Problem("expired", 409)
            if draft.project_id != scope:
                raise Problem("project_missing", 404)
            if draft.expires <= time.monotonic():
                self.discard(token)
                raise Problem("expired", 409)
            if draft.meta["singleColumn"] and not one_column:
                raise Problem("one_column")
            if not project_id and not name:
                raise Problem("project_name")

            destination = self.tables / token
            moved = False
            try:
                with self.connection() as db:
                    db.execute("BEGIN IMMEDIATE")
                    if project_id:
                        self._project(db, project_id)
                    else:
                        project_id = self._create(db, name, description)
                    now = timestamp()
                    meta = draft.meta.copy()
                    filename = meta.pop("name")
                    duration = meta.pop("durationMs")
                    db.execute(
                        "INSERT INTO datasets VALUES (?, ?, ?, ?, ?)",
                        (token, project_id, filename, now, json.dumps(meta, ensure_ascii=False)),
                    )
                    db.execute("UPDATE projects SET updatedAt=? WHERE id=?", (now, project_id))
                    db.execute(
                        """INSERT INTO events(projectId,datasetId,kind,time,durationMs)
                                  VALUES (?, ?, 'import', ?, ?)""",
                        (project_id, token, now, duration),
                    )
                    draft.folder.rename(destination)
                    moved = True
            except Exception:
                if moved:
                    destination.rename(draft.folder)
                raise
            del self.pending[token]
            return {"projectId": project_id, "datasetId": token}


def dataset_info(result: dict):
    meta = json.loads(result.pop("metadata"))
    # Version 1 is scoped to its dataset. Column IDs match the physical snapshot.
    return {
        **result,
        **meta,
        "activeVersionId": 1,
        "parentId": None,
        "operation": "import",
        "schema": [
            {"columnId": f"c{i}", "name": name, "type": "string"}
            for i, name in enumerate(meta["columns"])
        ],
    }
