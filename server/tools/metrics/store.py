"""Keep metric definitions attached to their source and retain immutable revisions."""

import json
import sqlite3

from server.core.errors import Problem
from server.core.identifiers import new_id, timestamp
from server.core.serialization import dump
from server.projects.metadata import require_current


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS business_metrics(
            id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            dataset TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
            label TEXT NOT NULL, revision INTEGER NOT NULL,
            UNIQUE(project,label));
        CREATE INDEX IF NOT EXISTS metric_source ON business_metrics(dataset);
        CREATE TABLE IF NOT EXISTS metric_revisions(
            metric TEXT NOT NULL REFERENCES business_metrics(id) ON DELETE CASCADE,
            revision INTEGER NOT NULL, recorded TEXT NOT NULL,
            version INTEGER NOT NULL, definition TEXT NOT NULL,
            PRIMARY KEY(metric,revision));
    """)


def _entry(row):
    return {
        "id": row["id"],
        "datasetId": row["dataset"],
        "revision": row["revision"],
        "time": row["recorded"],
        "versionId": row["version"],
        **json.loads(row["definition"]),
    }


def current(db, project):
    return [
        _entry(row)
        for row in db.execute(
            """SELECT m.id,m.dataset,r.* FROM business_metrics m JOIN metric_revisions r
               ON m.id=r.metric AND m.revision=r.revision
               WHERE m.project=? ORDER BY m.rowid""",
            (project,),
        )
    ]


def history(db, project, key):
    rows = db.execute(
        """SELECT m.id,m.dataset,r.* FROM business_metrics m JOIN metric_revisions r
           ON m.id=r.metric WHERE m.project=? AND m.id=? ORDER BY r.revision DESC""",
        (project, key),
    )
    entries = [_entry(row) for row in rows]
    if not entries:
        raise Problem("not_found", 404)
    return entries


def selected(db, project, key, revision):
    row = db.execute(
        """SELECT m.id,m.dataset,r.* FROM business_metrics m JOIN metric_revisions r
           ON m.id=r.metric AND m.revision=r.revision WHERE m.project=? AND m.id=?""",
        (project, key),
    ).fetchone()
    if not row or row["revision"] != revision:
        raise Problem("metric_changed", 409)
    return _entry(row)


def save(catalog, data, body, key=None):
    project, dataset = data["projectId"], data["id"]
    name = body.name.strip()
    if not name or (key is None) != (body.revision == 0):
        raise Problem("invalid")
    label = " ".join(name.casefold().split())
    definition = {
        "name": name,
        "unit": body.unit.strip(),
        "description": body.description.strip(),
        "share": body.share,
        "labels": {c: data["columns"][int(c[1:])] for c in body.spec.fields()},
        "spec": body.spec.model_dump(exclude_none=True),
    }
    revision = body.revision + 1
    with catalog.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        require_current(db, data, body.epoch)
        try:
            if key is None:
                key = new_id()
                db.execute(
                    "INSERT INTO business_metrics VALUES(?,?,?,?,?)",
                    (key, project, dataset, label, revision),
                )
            else:
                previous = selected(db, project, key, body.revision)
                if previous["datasetId"] != dataset:
                    raise Problem("invalid")
                db.execute(
                    "UPDATE business_metrics SET label=?,revision=? WHERE id=?",
                    (label, revision, key),
                )
        except sqlite3.IntegrityError as exc:
            raise Problem("metric_name", 409) from exc
        db.execute(
            "INSERT INTO metric_revisions VALUES(?,?,?,?,?)",
            (key, revision, timestamp(), data["versionId"], dump(definition)),
        )
        return selected(db, project, key, revision)


def remove(catalog, project, key, revision):
    with catalog.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        selected(db, project, key, revision)
        db.execute("DELETE FROM business_metrics WHERE id=? AND project=?", (key, project))
    return {"deleted": True}
