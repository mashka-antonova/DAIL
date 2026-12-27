"""Immutable plan revisions, one run per explicit start, and append-only reviews."""

import json
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import duckdb

from .audit_engine import ALGORITHM, calculate, database
from .audit_plan import Plan
from .catalog import new_id, timestamp
from .evidence import by_id
from .import_csv import Problem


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

    def shutdown(self):
        with self.lock:
            for task in self.tasks.values():
                self.stop(task)
        self.pool.shutdown(wait=True)

    def _plan(self, db, dataset):
        row = db.execute(
            "select revision,settings from quality_plans where dataset=? order by revision desc limit 1",
            (dataset,),
        ).fetchone()
        if row:
            return row["revision"], json.loads(row["settings"])
        return 0, Plan().validated(0)

    def history(self, data):
        with self.catalog.connection() as db:
            revision, settings = self._plan(db, data["id"])
            items = db.execute(
                """select id,revision,time,state,progress,phase,durationMs,algorithm,error
                 from quality_runs where dataset=? order by time desc""",
                (data["id"],),
            )
            return {"settings": settings, "revision": revision, "runs": [dict(r) for r in items]}

    def submit(self, data, submission, launch):
        settings = submission.settings.validated(len(data["columns"]))
        dataset = data["id"]
        with self.lock:
            if launch and self.tasks:
                raise Problem("audit_busy", 409)
            with self.catalog.connection() as db:
                db.execute("begin immediate")
                revision, current = self._plan(db, dataset)
                if (
                    submission.revision is not None
                    and revision != submission.revision
                    and current != settings
                ):
                    raise Problem("audit_changed", 409)
                if revision == 0 or current != settings:
                    revision += 1
                    db.execute(
                        "insert into quality_plans values(?,?,?,?)",
                        (dataset, revision, timestamp(), dump(settings)),
                    )
                if not launch:
                    return {"revision": revision, "settings": json.loads(dump(settings))}
                key = new_id()
                db.execute(
                    """insert into quality_runs(id,dataset,revision,time,state,phase,algorithm)
                        values(?,?,?,?,'queued','profile',?)""",
                    (key, dataset, revision, timestamp(), ALGORITHM),
                )
            task = {"cancel": threading.Event(), "db": None}
            self.tasks[key] = task
            self.pool.submit(self._work, key, data, settings, task)
            return {"id": key, "revision": revision, "settings": json.loads(dump(settings))}

    def paths(self, data, key):
        return self.folder / (key + ".duckdb"), self.catalog.tables / data["id"] / "v1.parquet"

    def _work(self, key, data, settings, task):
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

        path, source = self.paths(data, key)
        result = error = None
        try:
            progress("profile", 0)
            with database(path, source) as con:
                with self.lock:
                    task["db"] = con
                try:
                    result = dump(calculate(con, data, settings, progress))
                finally:
                    with self.lock:
                        task["db"] = None
            state = "done"
        except Cancelled:
            state = "cancelled"
        # This is the outer worker boundary. Every failure must finish the run.
        except Exception as exc:  # noqa: BLE001
            state = "error"
            error = "storage" if isinstance(exc, (OSError, duckdb.IOException)) else "calculation"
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
                "select 1 from quality_runs where id=? and dataset=?", (key, data["id"])
            ).fetchone():
                raise Problem("not_found", 404)
            if task := self.tasks.get(key):
                self.stop(task)
            return {"cancelled": bool(task)}

    def get(self, data, key):
        with self.catalog.connection() as db:
            item = db.execute(
                """select r.*,p.settings from quality_runs r join quality_plans p using(dataset,revision)
                               where r.dataset=? and r.id=?""",
                (data["id"], key),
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
                from quality_runs r join quality_plans p using(dataset,revision)
                where r.dataset=? and r.state='done' and r.algorithm=? and r.time<? order by r.time desc limit 1""",
                (data["id"], row["algorithm"], row["time"]),
            ).fetchone()
            old = {f["id"] for f in json.loads(previous["findings"])} if previous else set()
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
                f["repeated"] = f["id"] in old and same_check(f, old_settings, settings)
                if f["repeated"] and f["id"] in prior:
                    f["previous"] = prior[f["id"]]
                f["status"] = statuses.get(f["id"], "review")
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

    def open(self, data, key):
        run = self.get(data, key)
        if run["state"] != "done":
            raise Problem("invalid")
        return run, database(*self.paths(data, key), reading=True)
