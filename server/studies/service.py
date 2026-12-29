"""Two views of one local investigation, with immutable revisions and step runs."""

import hashlib
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, Query

from server.core.database import database
from server.core.errors import Problem
from server.core.identifiers import new_id, timestamp
from server.projects.import_csv import PAGE_SIZE
from server.projects.metadata import require_current
from server.quality import engine as audit_engine
from server.quality.plan import Plan, Submission
from server.quality.store import Cancelled, dump
from server.studies import plan as study_plan
from server.studies import results as study_results
from server.studies.plan import Edit, Execute, Revision, Start, View, arrange, parameters


def _settings(db, data):
    row = db.execute(
        """SELECT revision,settings FROM quality_plans WHERE dataset=? AND versionId=?
           ORDER BY revision DESC LIMIT 1""",
        (data["id"], data["versionId"]),
    ).fetchone()
    return (row[0], row[1]) if row else (0, dump(Plan().validated(len(data["columns"]))))


def _fingerprint(settings):
    # Pydantic's default percentages may be stored as 30 and edited ones as
    # 30.0. Normalize without changing the saved plan or its revision.
    normalized = Plan.model_validate_json(settings).model_dump_json(by_alias=True)
    return hashlib.sha256(normalized.encode()).hexdigest()


def _summary(row):
    return {
        k: row[k]
        for k in ("id", "versionId", "mode", "status", "question", "revision", "updatedAt")
    }


def _load(db, data, key):
    row = db.execute(
        """SELECT * FROM studies WHERE id=? AND dataset=? AND versionId=? AND projectId=?""",
        (key, data["id"], data["versionId"], data["projectId"]),
    ).fetchone()
    if not row:
        raise Problem("not_found", 404)
    return row


class Job:
    """Owned calculations can be interrupted. A shared, pre-existing audit stays alive."""

    def __init__(self):
        self.cancel = threading.Event()
        self.lock = threading.Lock()
        self.connection = None
        self.step = None
        self.progress = 0

    def check(self):
        if self.cancel.is_set():
            raise Cancelled()

    def stop(self):
        self.cancel.set()
        with self.lock:
            if self.connection is not None:
                self.connection.interrupt()

    @contextmanager
    def database(self, path):
        with database(Path(":memory:"), path) as db:
            with self.lock:
                self.connection = db
            try:
                self.check()
                yield db
            finally:
                with self.lock:
                    self.connection = None


class Studies:
    def __init__(self, catalog, audits, versions):
        self.catalog = catalog
        self.audits = audits
        self.lock = threading.RLock()
        self.jobs = {}
        self.pool = ThreadPoolExecutor(1, thread_name_prefix="DAIL-study")
        with catalog.connection() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS studies(
                    id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id),
                    dataset TEXT NOT NULL REFERENCES datasets(id), versionId INTEGER NOT NULL,
                    mode TEXT NOT NULL, question TEXT NOT NULL, revision INTEGER NOT NULL,
                    updatedAt TEXT NOT NULL, status TEXT NOT NULL, clarification TEXT, error TEXT,
                    failedStep TEXT, steps TEXT NOT NULL);
                CREATE INDEX IF NOT EXISTS study_lookup ON studies(dataset,versionId,updatedAt);
                CREATE TABLE IF NOT EXISTS study_revisions(
                    task TEXT NOT NULL REFERENCES studies(id),revision INTEGER NOT NULL,
                    time TEXT NOT NULL, question TEXT NOT NULL, plan TEXT NOT NULL,
                    source TEXT NOT NULL, PRIMARY KEY(task,revision));
                CREATE TABLE IF NOT EXISTS study_runs(
                    id TEXT PRIMARY KEY,task TEXT NOT NULL,revision INTEGER NOT NULL,
                    time TEXT NOT NULL,entry TEXT NOT NULL,
                    FOREIGN KEY(task,revision) REFERENCES study_revisions(task,revision));
                CREATE INDEX IF NOT EXISTS study_runs_history ON study_runs(task,time);
                UPDATE studies SET status='error',error='interrupted' WHERE status='running';
            """)

    def shutdown(self):
        with self.lock:
            for job in self.jobs.values():
                job.stop()
        self.pool.shutdown(wait=True)

    @staticmethod
    def validate(data, plan):
        return study_plan.validate(data, plan, complete=True)

    def list(self, data, all_versions=False):
        with self.catalog.connection() as db:
            records = db.execute(
                """SELECT * FROM studies WHERE projectId=? AND dataset=? AND (? OR versionId=?)
                   ORDER BY updatedAt DESC""",
                (data["projectId"], data["id"], all_versions, data["versionId"]),
            )
            items = []
            for row in records:
                item = _summary(row)
                if row["versionId"] != data["activeVersionId"]:
                    item["status"] = "stale"
                items.append(item)
            return items

    def create(self, data, body):
        edits, clarification = (
            (body.plan, None) if body.plan else study_plan.infer(data, body.question, body.columnId)
        )
        steps = arrange(data, edits) if edits else []
        key, now = new_id(), timestamp()
        with self.catalog.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            require_current(db, data, body.epoch)
            db.execute(
                """INSERT INTO studies(id,projectId,dataset,versionId,mode,question,revision,
                    updatedAt,status,clarification,steps) VALUES (?,?,?,?,?,?,1,?,?,?,?)""",
                (
                    key,
                    data["projectId"],
                    data["id"],
                    data["versionId"],
                    body.mode,
                    body.question,
                    now,
                    "clarification" if clarification else "idle",
                    clarification,
                    dump(steps),
                ),
            )
            db.execute(
                "INSERT INTO study_revisions VALUES (?,1,?,?,?,?)",
                (key, now, body.question, dump(steps), "manual" if body.plan else "local"),
            )
        return self.get(data, key)

    def propose(self, data, task, plan, revision=None):
        normalized = self.validate(data, plan)
        edits = [Edit.model_validate(step) for step in normalized]
        return self.revise(data, task, edits, revision, source="assistant")

    def revise(self, data, key, edits, revision, question=None, epoch=None, source="manual"):
        with self.lock, self.catalog.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            require_current(db, data, epoch)
            row = _load(db, data, key)
            if revision is not None and revision != row["revision"]:
                raise Problem("audit_changed", 409)
            if key in self.jobs:
                raise Problem("audit_busy", 409)
            now, number = timestamp(), row["revision"] + 1
            q = row["question"] if question is None else question
            steps = arrange(data, edits, json.loads(row["steps"]))
            if q != row["question"]:
                for s in steps:
                    if s["kind"] == "audit" and s["runId"]:
                        s.update(runId=None, stale=True)
            db.execute(
                "INSERT INTO study_revisions VALUES (?,?,?,?,?,?)",
                (key, number, now, q, dump(steps), source),
            )
            db.execute(
                """UPDATE studies SET revision=?,question=?,steps=?,status='idle',
                   clarification=NULL,error=NULL,failedStep=NULL,updatedAt=? WHERE id=?""",
                (number, q, dump(steps), now, key),
            )
        return self.get(data, key)

    def view(self, data, key, mode):
        with self.catalog.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            require_current(db, data, None)
            _load(db, data, key)
            db.execute("UPDATE studies SET mode=? WHERE id=?", (mode, key))
        return self.get(data, key)

    def get(self, data, task):
        with self.lock, self.catalog.connection() as db:
            db.execute("BEGIN")
            row = _load(db, data, task)
            active, epoch = db.execute(
                "SELECT activeVersionId,epoch FROM datasets WHERE id=?", (data["id"],)
            ).fetchone()
            active = active == data["versionId"]
            history = {
                r["id"]: json.loads(r["entry"])
                for r in db.execute(
                    "SELECT id,entry FROM study_runs WHERE task=? ORDER BY time DESC", (task,)
                )
            }
            steps = json.loads(row["steps"])
            job = self.jobs.get(task)
            done = set()
            for s in steps:
                run = history.get(s.pop("runId"))
                stale = s.pop("stale", False)
                ready = done.issuperset(s["dependsOn"])
                if run:
                    stale = not ready or run["algorithm"] != study_results.ALGORITHM
                    if s["kind"] == "audit":
                        fingerprint = _fingerprint(_settings(db, data)[1])
                        stale |= (
                            run["rules"] != fingerprint
                            or run["auditAlgorithm"] != audit_engine.ALGORITHM
                        )
                if job and s["id"] == job.step and (not run or stale):
                    status = "running"
                elif row["failedStep"] == s["id"] and row["status"] in ("error", "cancelled"):
                    status = row["status"]
                elif stale or not active:
                    status = "stale"
                elif run:
                    status = "done"
                    done.add(s["id"])
                else:
                    status = "ready" if ready else "waiting"
                s.update(run=run, status=status)
            status = row["status"]
            if not active:
                status = "stale"
            elif status not in ("running", "cancelled", "error", "clarification"):
                if any(step["status"] == "stale" for step in steps):
                    status = "stale"
                else:
                    status = "done" if steps and len(done) == len(steps) else "idle"
            return {
                **_summary(row),
                "active": active,
                "columns": data["columns"],
                "epoch": epoch,
                "status": status,
                "clarification": row["clarification"],
                "error": row["error"],
                "steps": steps,
                "history": list(history.values()),
                "progress": job.progress if job else (100 if status == "done" else 0),
            }

    def start(self, data, task, args, step_id=None):
        with self.lock:
            state = self.get(data, task)
            if args.revision is not None and state["revision"] != args.revision:
                raise Problem("audit_changed", 409)
            if not state["active"]:
                raise Problem("version_changed", 409)
            if task in self.jobs or state["clarification"]:
                return state
            if step_id is None and state["mode"] != "quick":
                raise Problem("invalid")
            todo = [s for s in state["steps"] if step_id is None or s["id"] == step_id]
            if not todo:
                raise Problem("not_found", 404)
            if step_id and not set(todo[0]["dependsOn"]).issubset(
                s["id"] for s in state["steps"] if s["status"] == "done"
            ):
                raise Problem("invalid", 409)
            todo = [s for s in todo if s["status"] != "done"]
            if not todo:
                return state
            if self.jobs:
                raise Problem("audit_busy", 409)
            with self.catalog.connection() as db:
                db.execute("BEGIN IMMEDIATE")
                require_current(db, data, args.epoch)
                db.execute(
                    """UPDATE studies SET status='running',error=NULL,failedStep=NULL,updatedAt=?
                       WHERE id=?""",
                    (timestamp(), task),
                )
            job = self.jobs[task] = Job()
            job.step = todo[0]["id"]
            self.pool.submit(self._work, data, task, state, todo, job)
            return self.get(data, task)

    def stop(self, data, task):
        with self.lock:
            self.get(data, task)
            if job := self.jobs.get(task):
                job.stop()
            return self.get(data, task)

    def _audit(self, data, job):
        """Reuse only results from this dataset, snapshot, algorithm and exact configuration."""
        with self.catalog.lock, self.audits.lock:
            with self.catalog.connection() as db:
                require_current(db, data, data["epoch"])
                rev, settings = _settings(db, data)
                fingerprint = _fingerprint(settings)
                candidates = db.execute(
                    """SELECT r.id,p.settings FROM quality_runs r JOIN quality_plans p
                       USING(dataset,revision,versionId) WHERE r.dataset=? AND r.versionId=?
                       AND r.algorithm=? AND r.state IN ('done','queued','running')
                       ORDER BY (r.state='done') DESC,r.time DESC""",
                    (data["id"], data["versionId"], audit_engine.ALGORITHM),
                )
                row = next(
                    (r for r in candidates if _fingerprint(r["settings"]) == fingerprint), None
                )
            reused = row is not None
            if reused:
                key = row["id"]
            else:
                job.check()
                plan = Plan.model_validate_json(settings) if rev else Plan()
                body = Submission(settings=plan, revision=rev)
                key = self.audits.submit(data, body, True)["id"]
        completed = False
        try:
            while True:
                job.check()
                with self.catalog.connection() as db:
                    require_current(db, data, data["epoch"])
                    progress = db.execute(
                        "SELECT state,progress FROM quality_runs WHERE id=?", (key,)
                    ).fetchone()
                job.progress = progress["progress"]
                if progress["state"] == "done":
                    completed = True
                    return self.audits.get(data, key), reused, fingerprint
                if progress["state"] == "cancelled":
                    raise Cancelled()
                if progress["state"] == "error":
                    raise Problem("storage", 503)
                job.cancel.wait(0.10)
        finally:
            if not reused and not completed:
                self.audits.cancel(data, key)

    def _execute(self, data, job, step, state):
        job.check()
        with self.catalog.connection() as db:
            require_current(db, data, data["epoch"])
        start = time.monotonic()
        entry = {
            "id": new_id(),
            "kind": step["kind"],
            "stepId": step["id"],
            "revision": state["revision"],
            "time": timestamp(),
            "params": parameters(step),
            "algorithm": study_results.ALGORITHM,
        }
        if step["kind"] == "schema":
            result = study_results.schema(data)
        elif step["kind"] == "audit":
            audit, reused, rules = self._audit(data, job)
            entry.update(rules=rules, auditAlgorithm=audit["algorithm"])
            with job.database(self.catalog.snapshot(data)) as db:
                result = study_results.audit_summary(audit, reused, state["question"], db)
        else:
            compute = study_results.preview if step["kind"] == "preview" else study_results.counts
            with job.database(self.catalog.snapshot(data)) as db:
                result = compute(db, data, step)
        entry.update(result=result, durationMs=round((time.monotonic() - start) * 1000))
        job.check()
        with self.lock, self.catalog.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            require_current(db, data, data["epoch"])
            job.check()
            current = _load(db, data, state["id"])
            if current["revision"] != state["revision"]:
                raise Problem("audit_changed", 409)
            if step["kind"] == "audit" and _fingerprint(_settings(db, data)[1]) != entry["rules"]:
                raise Problem("audit_changed", 409)
            steps = json.loads(current["steps"])
            saved = next(s for s in steps if s["id"] == step["id"])
            saved["runId"] = entry["id"]
            saved.pop("stale", None)
            db.execute(
                "INSERT INTO study_runs VALUES (?,?,?,?,?)",
                (entry["id"], state["id"], state["revision"], entry["time"], dump(entry)),
            )
            db.execute(
                "UPDATE studies SET steps=?,updatedAt=? WHERE id=?",
                (dump(steps), timestamp(), state["id"]),
            )

    def _work(self, data, task, state, todo, job):
        status, error, failed = "idle", None, None
        try:
            for step in todo:
                job.step, job.progress = step["id"], 0
                self._execute(data, job, step, state)
            if all(s["status"] == "done" for s in self.get(data, task)["steps"]):
                status = "done"
        except Cancelled:
            status = "cancelled"
        except Exception as exc:  # noqa: BLE001 - close the job even on an unexpected engine error
            status = "error"
            error = exc.code if isinstance(exc, Problem) else "calculation"
        finally:
            with self.lock:
                if job.cancel.is_set() and status != "done":
                    status, error = "cancelled", None
                if status in ("error", "cancelled"):
                    failed = job.step
                try:
                    with self.catalog.connection() as db:
                        db.execute(
                            """UPDATE studies SET status=?,error=?,failedStep=?,updatedAt=?
                               WHERE id=?""",
                            (status, error, failed, timestamp(), task),
                        )
                finally:
                    self.jobs.pop(task, None)

    def _run(self, data, task, run_id):
        with self.catalog.connection() as db:
            _load(db, data, task)
            item = db.execute(
                """SELECT entry,question FROM study_runs r JOIN study_revisions p USING(task,revision)
                   WHERE r.task=? AND r.id=?""",
                (task, run_id),
            ).fetchone()
            if item is None:
                raise Problem("not_found", 404)
            return json.loads(item["entry"]), item["question"]

    def router(self):
        routes = APIRouter(
            prefix="/api/v1/projects/{project_id}/datasets/{dataset_id}/versions/{version_id}/investigations"
        )

        def source(project_id: str, dataset_id: str, version_id: int):
            return self.catalog.dataset(project_id, dataset_id, version_id)

        selected = Depends(source)

        @routes.get("")
        def index(all_versions: bool = False, data=selected):
            return self.list(data, all_versions)

        @routes.post("")
        def create(body: Start, data=selected):
            return self.create(data, body)

        @routes.get("/{task}")
        def read(task: str, data=selected):
            return self.get(data, task)

        @routes.post("/{task}/plan")
        def plan(task: str, body: Revision, data=selected):
            return self.revise(data, task, body.plan, body.revision, body.question, body.epoch)

        @routes.post("/{task}/mode")
        def mode(task: str, body: View, data=selected):
            return self.view(data, task, body.mode)

        @routes.post("/{task}/steps/{step_id}/runs")
        def step(task: str, step_id: str, body: Execute, data=selected):
            return self.start(data, task, body, step_id)

        @routes.post("/{task}/answer")
        def answer(task: str, body: Execute, data=selected):
            return self.start(data, task, body)

        @routes.post("/{task}/stop")
        def stop(task: str, data=selected):
            return self.stop(data, task)

        @routes.get("/{task}/runs/{run_id}/protocol")
        def protocol(task: str, run_id: str, lang: Literal["ru", "en"] = "ru", data=selected):
            run, question = self._run(data, task, run_id)
            return {"text": study_results.protocol(data, question, run, lang)}

        @routes.get("/{task}/runs/{run_id}/rows")
        def rows(
            task: str,
            run_id: str,
            bucket: str = Query(pattern=r"^(?:[1-9]|10|other|missing)$"),
            offset: int = Query(0, ge=0, le=1_000_000),
            limit: int = Query(PAGE_SIZE, ge=1, le=PAGE_SIZE),
            data=selected,
        ):
            run, _ = self._run(data, task, run_id)
            return study_results.rows(self.catalog, data, run, bucket, offset, limit)

        return routes
