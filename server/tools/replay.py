"""Re-run a saved read-only query on the same tables, never on client-provided SQL."""

import json
import secrets
from threading import Lock

from fastapi import APIRouter
from pydantic import Field

from server.analyst.history import data_for, message, signature, table_list
from server.analyst.plan import HIDDEN, shared
from server.analyst.sql.plan import SqlError
from server.analyst.sql.sandbox import Sandbox
from server.core.contracts import Strict
from server.core.errors import Problem
from server.core.serialization import fingerprint


class Replay(Strict):
    query: int = Field(ge=0, le=47)
    approval: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")


def _hidden(data):
    return {
        f"c{j}"
        for j, name in enumerate(data["columns"])
        if j in data["sensitiveColumns"] or shared(name) == HIDDEN
    }


def _run(catalog, project, key, body, nonce):
    with catalog.connection() as db:
        db.execute("BEGIN")
        saved = message(db, project, key)
        report = json.loads(saved["body"])
        queries = report["queries"]
        if saved["state"] != "done" or body.query >= len(queries):
            raise Problem("invalid")
        sql = queries[body.query]["sql"]
        if not sql or queries[body.query]["error"]:
            raise Problem("invalid")
        marker = signature(db, project)
        available = {d["id"]: d for d in data_for(catalog, db, project)}
    # Aliases t1, t2 etc. belong to the original report, even after other imports.
    sources, hidden, headings, tables = {}, {}, {}, []
    for i, original in enumerate(report["tables"], 1):
        data = available.get(original["id"])
        if not data or len(data["columns"]) != len(original["columns"]):
            raise Problem("replay_unavailable", 409)
        tables.append(data)
        alias = f"t{i}"
        sources[alias] = catalog.snapshot(data)
        headings[alias] = {f"c{j}": label for j, label in enumerate(data["columns"])}
        hidden[alias] = _hidden(data)
        if data["versionId"] != original["versionId"]:
            previous = catalog.dataset(project, data["id"], original["versionId"])
            if _hidden(previous) != hidden[alias]:
                raise Problem("replay_unavailable", 409)

    def check():
        with catalog.connection() as db:
            if signature(db, project) != marker:
                raise Problem("version_changed", 409)

    try:
        with Sandbox(sources, check, hidden=hidden, headings=headings) as box:
            links = box.inspect(sql)
            seal = fingerprint([nonce, project, key, body.query, marker, links])
            if body.approval and body.approval != seal:
                raise Problem("version_changed", 409)
            result = None if links and not body.approval else box.execute(sql)
            check()
    except SqlError as exc:
        raise Problem("replay_unavailable", 409) from exc
    return {
        "links": links,
        "tables": table_list(tables),
        "approval": seal if result is None else None,
        "result": result,
    }


def router(catalog):
    routes = APIRouter(prefix="/api/v1/projects/{project_id}/tools")
    nonce = secrets.token_hex()
    lock = Lock()

    @routes.post("/replay/{key}")
    def replay(project_id: str, key: str, body: Replay):
        if not lock.acquire(blocking=False):
            raise Problem("analysis_busy", 409)
        try:
            return _run(catalog, project_id, key, body, nonce)
        finally:
            lock.release()

    return routes
