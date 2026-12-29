"""Resolve original and derived versions consistently for a table or whole project."""

import json
import sqlite3

from server.core.errors import Problem
from server.core.privacy import private


def require_current(db, data, epoch, code="version_changed"):
    """Reject writes and requests prepared against an obsolete working version."""
    row = db.execute(
        "select activeVersionId,epoch from datasets where id=?", (data["id"],)
    ).fetchone()
    if (
        not row
        or row[0] != data["versionId"]
        or row[1] != data["epoch"]
        or (epoch is not None and row[1] != epoch)
    ):
        raise Problem(code, 409)


def active_datasets(
    db: sqlite3.Connection, project_id: str, *, newest_first: bool = False
) -> list[dict]:
    """Fetch the active metadata of all project tables in one consistent read."""
    order = "d.createdAt DESC" if newest_first else "d.rowid"
    rows = db.execute(
        f"""
        SELECT d.*, v.info AS version_info, v.parentId AS parent_id, v.createdAt AS version_time
        FROM datasets d LEFT JOIN table_versions v
          ON v.dataset=d.id AND v.versionId=d.activeVersionId
        WHERE d.projectId=? ORDER BY {order}
    """,
        (project_id,),
    )
    datasets = []
    for row in rows:
        record = dict(row)
        version = {
            "info": record.pop("version_info"),
            "parentId": record.pop("parent_id"),
            "createdAt": record.pop("version_time"),
        }
        number = _version_number(record["activeVersionId"])
        datasets.append(_describe(record, number, version))
    return datasets


def _version_number(number: int) -> int:
    if not 1 <= number <= 2**31 - 1:
        raise Problem("not_found", 404)
    return number


def dataset_info(db: sqlite3.Connection, result: dict, version_id: int | None = None) -> dict:
    version_id = _version_number(result["activeVersionId"] if version_id is None else version_id)
    version = None
    if version_id > 1:
        version = db.execute(
            "SELECT info,parentId,createdAt FROM table_versions WHERE dataset=? AND versionId=?",
            (result["id"], version_id),
        ).fetchone()
    return _describe(result, version_id, version)


def _describe(result: dict, version_id: int, version: dict | sqlite3.Row | None) -> dict:
    meta = json.loads(result.pop("metadata"))
    meta.setdefault("fileName", result["name"])
    meta["sourceVersionId"] = 1
    if version_id > 1:
        if version is None or version["info"] is None:
            raise Problem("not_found", 404)
        info = json.loads(version["info"])
        # Older prepared snapshots inherited all CSV metadata from V1.
        # Descendants of a full refresh inherit it from their own upload.
        meta.update(info.get("source", {}))
        meta.update(
            columns=info["columns"],
            snapshotSha256=info["snapshotSha256"],
            sensitiveColumns=info["sensitiveColumns"],
            version=f"V{version_id}",
            parentId=version["parentId"],
            sourceRunId=info["sourceRunId"],
            operation=info.get("operation", "prepare"),
            versionCreatedAt=version["createdAt"],
        )
    if "sensitiveColumns" not in meta:
        meta["sensitiveColumns"] = [i for i, name in enumerate(meta["columns"]) if private(name)]
    return {
        **result,
        "versionId": version_id,
        "versionCreatedAt": result["createdAt"],
        "sourceRunId": None,
        "parentId": None,
        "operation": "import",
        **meta,
        "schema": [
            {"columnId": f"c{i}", "name": name, "type": "string"}
            for i, name in enumerate(meta["columns"])
        ],
    }
