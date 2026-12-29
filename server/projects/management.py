"""Project controls use server-owned IDs, never paths provided by the browser."""

import json
import re
import sqlite3
from pathlib import Path

from fastapi import APIRouter
from pydantic import Field

from server.core.contracts import Strict
from server.core.errors import Problem
from server.core.identifiers import timestamp


class Revision(Strict):
    updatedAt: str = Field(min_length=1, max_length=64)


class Rename(Revision):
    name: str = Field(min_length=1, max_length=120)


class Deletion(Revision):
    confirm: bool


def check_project(catalog, db, project_id, body):
    project = catalog.project_row(db, project_id)
    if project["updatedAt"] != body.updatedAt:
        raise Problem("project_changed", 409)


def idle(db, dataset):
    # A worker may still be writing a result or sending a confirmed question.
    busy = db.execute(
        """SELECT 1 FROM quality_runs WHERE dataset=? AND state IN ('queued','running')
           UNION ALL SELECT 1 FROM studies WHERE dataset=? AND status='running'
           UNION ALL SELECT 1 FROM assistant_runs WHERE dataset=? AND state IN ('checking','thinking')
           UNION ALL SELECT 1 FROM analyst_messages m JOIN analyst_dialogs d ON m.dialogId=d.id
             WHERE m.state='running' AND d.projectId=(SELECT projectId FROM datasets WHERE id=?)
           LIMIT 1""",
        (dataset, dataset, dataset, dataset),
    ).fetchone()
    if busy:
        raise Problem("assistant_busy", 409)


def safe_id(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-f0-9]{32}", value):
        raise Problem("storage", 503)
    return value


def owned_paths(root: Path, dataset, inventory):
    """Derive exact filenames from registered snapshots only. No recursive deletion."""
    folder = root / "tables" / safe_id(dataset)
    files = [folder / "original.csv", folder / "v1.parquet"]
    for number in inventory["versions"]:
        if not isinstance(number, int) or number < 2:
            raise Problem("storage", 503)
        files.append(folder / f"v{number}.parquet")
    for number in inventory.get("uploads", []):
        if number not in inventory["versions"]:
            raise Problem("storage", 503)
        files.append(folder / f"v{number}.csv")
    files.extend(root / "previews" / (safe_id(key) + ".parquet") for key in inventory["previews"])
    files.extend(
        root / "audits" / (safe_id(key) + suffix)
        for key in inventory["audits"]
        for suffix in (".duckdb", ".duckdb.wal")
    )
    for path in (root / "tables", folder, root / "previews", root / "audits", *files):
        if path.is_symlink() or path.is_junction() or path.resolve() != path:
            raise Problem("storage", 503)
    return folder, files


def cleanup(catalog):
    # A reader on Windows might briefly hold a file open after deletion. Retain
    # only generated IDs, never paths, names or values. Resume after a restart.
    pending = False
    try:
        with catalog.lock, catalog.connection() as db:
            root = catalog.path.parent.resolve(strict=True)
            for dataset, raw in db.execute(
                "SELECT dataset,inventory FROM pending_removals"
            ).fetchall():
                try:
                    if db.execute("SELECT 1 FROM datasets WHERE id=?", (dataset,)).fetchone():
                        raise Problem("storage", 503)
                    folder, files = owned_paths(root, dataset, json.loads(raw))
                    for file in files:
                        file.unlink(missing_ok=True)
                    if folder.exists() and not any(folder.iterdir()):
                        folder.rmdir()
                    db.execute("DELETE FROM pending_removals WHERE dataset=?", (dataset,))
                except (OSError, Problem, ValueError, TypeError, KeyError):
                    pending = True
    except (OSError, sqlite3.Error):
        pending = True
    return pending


def erase_metadata(db, dataset):
    # A project-wide dialogue may contain facts derived from any of its sources.
    db.execute(
        """DELETE FROM analyst_dialogs WHERE EXISTS
                  (SELECT 1 FROM json_each(analyst_dialogs.versions) WHERE key=?)""",
        (dataset,),
    )
    for table in ("quality_decisions", "quality_resolutions"):
        db.execute(
            f"DELETE FROM {table} WHERE runId IN (SELECT id FROM quality_runs WHERE dataset=?)",
            (dataset,),
        )
    for table in ("study_runs", "study_revisions"):
        db.execute(
            f"DELETE FROM {table} WHERE task IN (SELECT id FROM studies WHERE dataset=?)",
            (dataset,),
        )
    db.execute(
        """DELETE FROM assistant_allowance WHERE task IN (
            SELECT id FROM questions WHERE dataset=?
            UNION SELECT id FROM studies WHERE dataset=?
            UNION SELECT task FROM assistant_runs WHERE dataset=?
        )""",
        (dataset, dataset, dataset),
    )
    for table in (
        "assistant_runs",
        "questions",
        "studies",
        "dictionary_entries",
        "quality_runs",
        "quality_plans",
        "table_versions",
        "version_previews",
    ):
        db.execute(f"DELETE FROM {table} WHERE dataset=?", (dataset,))
    db.execute("DELETE FROM events WHERE datasetId=?", (dataset,))
    db.execute("DELETE FROM datasets WHERE id=?", (dataset,))


def remove(catalog, questions, project_id, body, dataset=None):
    if not body.confirm:
        raise Problem("invalid")
    with questions.lock, catalog.lock, catalog.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        check_project(catalog, db, project_id, body)
        keys = db.execute(
            "SELECT id FROM datasets WHERE projectId=? AND (? IS NULL OR id=?)",
            (project_id, dataset, dataset),
        ).fetchall()
        if dataset is not None and not keys:
            raise Problem("table_missing", 404)
        root = catalog.path.parent.resolve(strict=True)
        for (item,) in keys:
            if questions.current and questions.current[0][:2] == (project_id, item):
                raise Problem("analysis_busy", 409)
            idle(db, item)
            inventory = {
                name: [r[0] for r in db.execute(sql, (item,))]
                for name, sql in (
                    ("versions", "SELECT versionId FROM table_versions WHERE dataset=?"),
                    (
                        "uploads",
                        "SELECT versionId FROM table_versions WHERE dataset=? "
                        "AND json_extract(info,'$.operation')='refresh'",
                    ),
                    ("previews", "SELECT id FROM version_previews WHERE dataset=?"),
                    ("audits", "SELECT id FROM quality_runs WHERE dataset=?"),
                )
            }
            owned_paths(root, item, inventory)
            db.execute("INSERT INTO pending_removals VALUES (?,?)", (item, json.dumps(inventory)))
            erase_metadata(db, item)
        if dataset is None:
            db.execute("DELETE FROM events WHERE projectId=?", (project_id,))
            db.execute("DELETE FROM projects WHERE id=?", (project_id,))
        else:
            db.execute("UPDATE projects SET updatedAt=? WHERE id=?", (timestamp(), project_id))
    # No file is touched unless the metadata transaction committed.
    drafts = catalog.forget_drafts(project_id) if dataset is None else False
    return {"deleted": True, "cleanupPending": cleanup(catalog) or drafts}


def router(catalog, questions, analyst):
    with catalog.connection() as db:
        db.execute("""CREATE TABLE IF NOT EXISTS pending_removals (
            dataset TEXT PRIMARY KEY, inventory TEXT NOT NULL
        )""")
    cleanup(catalog)
    routes = APIRouter(prefix="/api/v1")

    @routes.post("/projects/{project_id}/rename")
    def rename(project_id: str, body: Rename):
        name = body.name.strip()
        if not name or any(ord(char) < 32 for char in name):
            raise Problem("project_name")
        with catalog.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            check_project(catalog, db, project_id, body)
            db.execute(
                "UPDATE projects SET name=?, updatedAt=? WHERE id=?",
                (name, timestamp(), project_id),
            )
        return {"name": name}

    @routes.post("/projects/{project_id}/datasets/{dataset_id}/rename")
    def rename_table(project_id: str, dataset_id: str, body: Rename):
        name = body.name.strip()
        if not name or any(ord(char) < 32 for char in name):
            raise Problem("table_name")
        with catalog.lock, catalog.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            check_project(catalog, db, project_id, body)
            row = db.execute(
                "SELECT name,metadata,activeVersionId FROM datasets WHERE projectId=? AND id=?",
                (project_id, dataset_id),
            ).fetchone()
            if not row:
                raise Problem("table_missing", 404)
            if name == row["name"]:
                return {"name": name}
            if any(
                name.casefold() == label.casefold()
                for (label,) in db.execute(
                    "SELECT name FROM datasets WHERE projectId=? AND id<>?",
                    (project_id, dataset_id),
                )
            ):
                raise Problem("table_name")
            # Only the display name changes. The first upload's actual name
            # stays pinned for byte-exact downloads, even on older projects.
            meta = json.loads(row["metadata"])
            meta.setdefault("fileName", row["name"])
            db.execute(
                "UPDATE datasets SET name=?,metadata=?,epoch=epoch+1 WHERE id=?",
                (name, json.dumps(meta, ensure_ascii=False), dataset_id),
            )
            now = timestamp()
            db.execute("UPDATE projects SET updatedAt=? WHERE id=?", (now, project_id))
            db.execute(
                "UPDATE version_previews SET state='stale' WHERE dataset=? AND state='ready'",
                (dataset_id,),
            )
            db.execute(
                "INSERT INTO events(projectId,datasetId,kind,time,durationMs,inputVersion) "
                "VALUES (?,?,'rename_table',?,0,?)",
                (project_id, dataset_id, now, row["activeVersionId"]),
            )
        return {"name": name}

    @routes.post("/projects/{project_id}/delete")
    def remove_project(project_id: str, body: Deletion):
        result = remove(catalog, questions, project_id, body)
        analyst.clear(project_id)
        return result

    @routes.post("/projects/{project_id}/datasets/{dataset_id}/delete")
    def remove_table(project_id: str, dataset_id: str, body: Deletion):
        result = remove(catalog, questions, project_id, body, dataset_id)
        analyst.clear(project_id)
        return result

    return routes
