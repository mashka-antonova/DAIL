"""Immutable plan revisions, one run per explicit start, and append-only reviews."""

import json
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import duckdb

from server.core.database import database
from server.core.errors import Problem
from server.core.identifiers import new_id, timestamp
from server.quality.engine import ALGORITHM, calculate
from server.quality.evidence import by_id
from server.quality.plan import Plan
from server.quality.recheck import compare, source_run


def dump(obj):
    return json.dumps(
        obj, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(",", ":")
    )


class Cancelled(Exception):
    pass


def same_check(f, old, current):
    """Compare only relevant settings for a finding on the same immutable dataset."""
    code = f["code"]
    if code in {"exact", "emptyRows", "empty", "space", "spaces", "leading", "invisible"}:
        return True
    fields = f["columns"]

    def signature(s):
        if code == "header":
            return s["style"]
        if code in {"key", "conflict", "missingKey"}:
            return (
                s["keys"],
                s["constant"] if code == "conflict" else [],
                [s["overrides"].get(str(i), s["global"]) for i in s["keys"]],
            )
        if code == "normalized":
            return sorted(s["normalize"]), (s["global"], s["overrides"]) if "missing" in s[
                "normalize"
            ] else None
        threshold = {"outlier": "iqr", "highMissing": "missing"}.get(code, code)
        return (
            [s["overrides"].get(str(i), s["global"]) for i in fields],
            s["thresholds"].get(threshold),
            next((r for r in s["rules"] if r["id"] == f.get("ruleId")), None),
        )

    return signature(old) == signature(current)


class Audits:
    def __init__(self, catalog):
        self.catalog = catalog
        self.folder = catalog.path.parent / "audits"
        self.folder.mkdir(exist_ok=True)
        self.lock = threading.RLock()
        self.pool = ThreadPoolExecutor(1, thread_name_prefix="DAIL")
        self.tasks = {}
        with catalog.connection() as db:
            db.executescript("""
            CREATE TABLE IF NOT EXISTS quality_plans (
              dataset TEXT REFERENCES datasets(id), revision INTEGER, stamp TEXT, settings TEXT NOT NULL,
              PRIMARY KEY(dataset,revision));
            CREATE TABLE IF NOT EXISTS quality_runs (
              id TEXT PRIMARY KEY, dataset TEXT, revision INTEGER, time TEXT NOT NULL,
              state TEXT NOT NULL, progress INTEGER DEFAULT 0, phase TEXT NOT NULL, durationMs INTEGER DEFAULT 0,
              algorithm TEXT NOT NULL, result TEXT, error TEXT,
              FOREIGN KEY(dataset,revision) REFERENCES quality_plans(dataset,revision));
            CREATE INDEX IF NOT EXISTS quality_dataset ON quality_runs(dataset,time);
            CREATE TABLE IF NOT EXISTS quality_decisions (
              id INTEGER PRIMARY KEY, runId TEXT REFERENCES quality_runs(id), findingId TEXT,
              status TEXT, comment TEXT, reason TEXT, time TEXT);
            CREATE INDEX IF NOT EXISTS quality_run_reviews ON quality_decisions(runId,findingId);
            UPDATE quality_runs SET state='error',error='interrupted' WHERE state IN ('running','queued');
            """)
            # Iteration II stored only V1. Preserve all existing run IDs,
            # decisions and on-disk indexes when opening a previous project.
            db.execute("BEGIN IMMEDIATE")
            for table in ("quality_plans", "quality_runs"):
                names = {r["name"] for r in db.execute(f"PRAGMA table_info({table})")}
                if "versionId" not in names:
                    db.execute(
                        f"ALTER TABLE {table} ADD COLUMN versionId INTEGER NOT NULL DEFAULT 1"
                    )
                if table == "quality_runs" and "sourceRunId" not in names:
                    db.execute(
                        "ALTER TABLE quality_runs ADD COLUMN sourceRunId TEXT REFERENCES quality_runs(id)"
                    )
            db.execute("""CREATE INDEX IF NOT EXISTS quality_version
                        ON quality_runs(dataset,versionId,time)""")
            db.execute("""CREATE INDEX IF NOT EXISTS quality_plan_version
                        ON quality_plans(dataset,versionId,revision)""")
            db.execute("""CREATE TABLE IF NOT EXISTS quality_resolutions (
                         id INTEGER PRIMARY KEY, runId TEXT NOT NULL REFERENCES quality_runs(id),
                         findingId TEXT NOT NULL, status TEXT NOT NULL, comment TEXT,
                         reason TEXT, time TEXT NOT NULL)""")
            db.execute("""CREATE INDEX IF NOT EXISTS quality_resolution_log
                        ON quality_resolutions(runId,id)""")

    def shutdown(self):
        with self.lock:
            for task in self.tasks.values():
                self.stop(task)
        self.pool.shutdown(wait=True)

    def _plan(self, db, data, source):
        row = db.execute(
            """select revision,settings from quality_plans where dataset=? and versionId=?
               order by revision desc limit 1""",
            (data["id"], data["versionId"]),
        ).fetchone()
        if row:
            return row["revision"], json.loads(row["settings"])
        return 0, source["settings"] if source else Plan().validated(0)

    def history(self, data):
        with self.catalog.connection() as db:
            source = source_run(db, data)
            revision, settings = self._plan(db, data, source)
            items = db.execute(
                """select id,revision,time,state,progress,phase,durationMs,algorithm,error,versionId,sourceRunId
                 from quality_runs where dataset=? and versionId=? order by time desc""",
                (data["id"], data["versionId"]),
            )
            return {
                "settings": settings,
                "revision": revision,
                "runs": [dict(r) for r in items],
                "sourceRun": source,
            }

    def submit(self, data, submission, launch):
        settings = submission.settings.validated(len(data["columns"]))
        dataset = data["id"]
        with self.lock:
            if launch and self.tasks:
                raise Problem("audit_busy", 409)
            with self.catalog.connection() as db:
                db.execute("begin immediate")
                source = source_run(db, data)
                revision, current = self._plan(db, data, source)
                if submission.sourceRunId is not None:
                    if not launch or not source or source["id"] != submission.sourceRunId:
                        raise Problem("not_found", 404)
                    if source["settings"] != settings:
                        raise Problem("audit_changed", 409)
                if source and source["settings"] != settings:
                    source = None
                if (
                    submission.revision is not None
                    and revision != submission.revision
                    and current != settings
                ):
                    raise Problem("audit_changed", 409)
                if revision == 0 or current != settings:
                    # The historic PK is (dataset,revision). Allocate globally,
                    # but only ever read the latest plan of the requested version.
                    revision = db.execute(
                        "select coalesce(max(revision),0)+1 from quality_plans where dataset=?",
                        (dataset,),
                    ).fetchone()[0]
                    db.execute(
                        """insert into quality_plans(dataset,revision,stamp,settings,versionId)
                           values(?,?,?,?,?)""",
                        (dataset, revision, timestamp(), dump(settings), data["versionId"]),
                    )
                if not launch:
                    return {"revision": revision, "settings": json.loads(dump(settings))}
                key = new_id()
                db.execute(
                    """insert into quality_runs(id,dataset,revision,time,state,phase,algorithm,versionId,sourceRunId)
                        values(?,?,?,?,'queued','profile',?,?,?)""",
                    (
                        key,
                        dataset,
                        revision,
                        timestamp(),
                        ALGORITHM,
                        data["versionId"],
                        source["id"] if source else None,
                    ),
                )
            task = {"cancel": threading.Event(), "db": None}
            self.tasks[key] = task
            self.pool.submit(self._work, key, data, settings, task, source)
            return {"id": key, "revision": revision, "settings": json.loads(dump(settings))}

    def path(self, key):
        return self.folder / (key + ".duckdb")

    def _work(self, key, data, settings, task, parent):
        start = time.monotonic()
        last = -1
        cancel = task["cancel"]

        def progress(phase, pct):
            nonlocal last
            if cancel.is_set():
                raise Cancelled()
            if last != pct:
                with self.catalog.connection() as db:
                    db.execute(
                        "update quality_runs set state='running',phase=?,progress=? where id=?",
                        (phase, pct, key),
                    )
                last = pct

        path = self.path(key)
        result = error = None
        try:
            progress("profile", 0)
            with database(path, self.catalog.snapshot(data)) as con:
                with self.lock:
                    task["db"] = con
                try:
                    calculated = calculate(con, data, settings, progress)
                    if parent:
                        with self.catalog.connection() as db:
                            calculated["recheck"] = compare(db, data, parent, calculated)
                    result = dump(calculated)
                finally:
                    with self.lock:
                        task["db"] = None
            state = "done"
        except Cancelled:
            state = "cancelled"
        # This is the outer worker boundary. Every failure must finish the run.
        except Exception as exc:  # noqa: BLE001
            state = "error"
            error = (
                "storage"
                if isinstance(exc, (OSError, duckdb.IOException, Problem))
                else "calculation"
            )
            if not cancel.is_set():
                # No values, paths or query strings in the application log.
                logging.getLogger("dail").warning("Quality run stopped (%s)", type(exc).__name__)
        with self.lock:
            if cancel.is_set():
                state, result, error = "cancelled", None, None
            try:
                if state != "done":
                    for file in (path, path.with_suffix(".duckdb.wal")):
                        try:
                            file.unlink(missing_ok=True)
                        except OSError:
                            pass
                with self.catalog.connection() as db:
                    db.execute(
                        """update quality_runs set state=?,result=?,error=?,durationMs=?,progress=? where id=?""",
                        (
                            state,
                            result,
                            error,
                            round((time.monotonic() - start) * 1000),
                            100 if state == "done" else last,
                            key,
                        ),
                    )
            finally:
                self.tasks.pop(key, None)

    @staticmethod
    def stop(task):
        task["cancel"].set()
        if task["db"] is not None:
            task["db"].interrupt()

    def cancel(self, data, key):
        with self.lock, self.catalog.connection() as db:
            if not db.execute(
                "select 1 from quality_runs where id=? and dataset=? and versionId=?",
                (key, data["id"], data["versionId"]),
            ).fetchone():
                raise Problem("not_found", 404)
            if task := self.tasks.get(key):
                self.stop(task)
            return {"cancelled": bool(task)}

    def get(self, data, key):
        with self.catalog.connection() as db:
            item = db.execute(
                """select r.*,p.settings from quality_runs r join quality_plans p using(dataset,revision,versionId)
                               where r.dataset=? and r.versionId=? and r.id=?""",
                (data["id"], data["versionId"], key),
            ).fetchone()
            if not item:
                raise Problem("not_found", 404)
            row = dict(item)
            settings = json.loads(row.pop("settings"))
            result = row.pop("result")
            if row["state"] != "done":
                return {**row, "settings": settings}
            result = json.loads(result)
            decisions = [
                dict(d)
                for d in db.execute(
                    """select d.runId,d.findingId,d.status,d.comment,d.reason,d.time
                 from quality_decisions d where d.runId=? order by d.id""",
                    (key,),
                )
            ]
            previous = db.execute(
                """select r.id,json_extract(r.result,'$.findings') as findings,p.settings
                from quality_runs r join quality_plans p using(dataset,revision,versionId)
                where r.dataset=? and r.versionId=? and r.state='done' and r.algorithm=? and r.time<? order by r.time desc limit 1""",
                (data["id"], data["versionId"], row["algorithm"], row["time"]),
            ).fetchone()
            old = (
                {f["id"]: f.get("checkRevision", 1) for f in json.loads(previous["findings"])}
                if previous
                else {}
            )
            old_settings = json.loads(previous["settings"]) if previous else {}
            prior = (
                {
                    d["findingId"]: dict(d)
                    for d in db.execute(
                        """select runId,findingId,status,time
                from quality_decisions where runId=? order by id""",
                        (previous["id"],),
                    )
                }
                if previous
                else {}
            )
            statuses = {d["findingId"]: d["status"] for d in decisions}
            for f in result["findings"]:
                # Always reopen for review on a new run. Never silently carry over
                # an acceptance when the data or a rule may have changed.
                f["repeated"] = old.get(f["id"]) == f.get("checkRevision", 1) and same_check(
                    f, old_settings, settings
                )
                if f["repeated"] and f["id"] in prior:
                    f["previous"] = prior[f["id"]]
                f["status"] = statuses.get(f["id"], "review")
            if recheck := result.get("recheck"):
                entries = [
                    dict(d)
                    for d in db.execute(
                        """select runId,findingId,status,comment,reason,time from quality_resolutions
                       where runId=? order by id""",
                        (key,),
                    )
                ]
                recheck["decisions"] = entries
                states = {d["findingId"]: d["status"] for d in entries}
                for f in recheck["cleared"]:
                    f["status"] = states.get(f["id"], "review")
            return {**row, **result, "settings": settings, "decisions": decisions, "data": data}

    def decide(self, data, key, fid, verdict):
        run = self.get(data, key)
        if run["state"] != "done":
            raise Problem("invalid")
        by_id(run, fid)
        with self.catalog.connection() as db:
            db.execute(
                """insert into quality_decisions(runId,findingId,status,comment,reason,time)
                          values(?,?,?,?,?,?)""",
                (key, fid, verdict.status, verdict.comment, verdict.reason, timestamp()),
            )
        return self.get(data, key)

    def resolve(self, data, key, fid, verdict):
        run = self.get(data, key)
        if not any(f["id"] == fid for f in run.get("recheck", {}).get("cleared", [])):
            raise Problem("not_found", 404)
        with self.catalog.connection() as db:
            db.execute(
                """insert into quality_resolutions(runId,findingId,status,comment,reason,time)
                   values(?,?,?,?,?,?)""",
                (key, fid, verdict.status, verdict.comment, verdict.reason, timestamp()),
            )
        return self.get(data, key)

    def open(self, data, key):
        run = self.get(data, key)
        if run["state"] != "done":
            raise Problem("invalid")
        return run, database(self.path(key), self.catalog.snapshot(data), reading=True)
