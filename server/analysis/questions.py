"""Version-bound analytical questions and immutable local answers."""

import json
import threading
from typing import Literal

from fastapi import APIRouter, Depends, Query
from pydantic import Field, ValidationError

from server.analysis import engine as query_engine
from server.analysis import parser as query_parse
from server.analysis.checks import run_checks
from server.analysis.grain import asks_grain, inspect_grain
from server.analysis.ranking import find_ranking, run_ranking
from server.core.contracts import Strict
from server.core.errors import Problem
from server.core.identifiers import new_id, timestamp
from server.projects.metadata import require_current
from server.quality.store import Cancelled
from server.studies.service import Job


class Question(Strict):
    epoch: int = Field(ge=0)
    question: str = Field(max_length=2000)
    mode: Literal["auto", "manual", "ai", "review", "report", "dictionary", "dictionary_ai"] = (
        "auto"
    )
    spec: dict | None = None
    previousId: str | None = Field(None, pattern=r"^q[0-9a-f]{32}$")
    requestId: str = Field(pattern=r"^[0-9a-f]{32}$")


class Local(Strict):
    epoch: int = Field(ge=0)
    requestId: str = Field(pattern=r"^[0-9a-f]{32}$")


class Run(Local):
    spec: dict


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False)


def scope(data):
    return data["projectId"], data["id"], data["versionId"]


def load(db, data, key):
    row = db.execute(
        """SELECT * FROM questions WHERE projectId=? AND dataset=? AND versionId=? AND id=?""",
        (*scope(data), key),
    ).fetchone()
    if not row:
        raise Problem("not_found", 404)
    return {
        **row,
        "taskId": key,
        "spec": json.loads(row["spec"]),
        "result": json.loads(row["result"]) if row["result"] else None,
    }


class Questions:
    def __init__(self, catalog, context):
        self.catalog = catalog
        self.context = context
        self.lock = threading.Lock()
        self.current = None
        with catalog.connection() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS questions(
                  id TEXT PRIMARY KEY,projectId TEXT NOT NULL REFERENCES projects(id),
                  dataset TEXT NOT NULL REFERENCES datasets(id),versionId INTEGER NOT NULL,
                  previousId TEXT REFERENCES questions(id),time TEXT NOT NULL, question TEXT NOT NULL,
                  spec TEXT NOT NULL,result TEXT,reason TEXT,source TEXT NOT NULL);
                CREATE INDEX IF NOT EXISTS questions_by_version ON questions(projectId,dataset,versionId,time);
            """)

    def get(self, data, key):
        with self.catalog.connection() as db:
            return load(db, data, key)

    def target(self, data, key):
        row = self.get(data, key)
        return {
            "active": data["versionId"] == data["activeVersionId"],
            "revision": 2 if row["result"] else 1,
            "steps": [],
            "status": "done" if row["result"] else "idle",
        }

    def calculate(self, data, spec, request_id, plan=None, control=None):
        job = Job()
        token = (*scope(data), request_id)
        with self.lock:
            if self.current:
                raise Problem("analysis_busy", 409)
            self.current = (token, job)
        try:
            job.check()
            if control:
                control.calculation = job
                control.check(True)
            result = query_engine.execute(self.catalog, data, spec, job)
            if plan and plan.get("checks"):
                result["checks"] = run_checks(self.catalog, data, plan["checks"], job)
            if plan and plan["kind"] == "ranking":
                result["ranking"] = run_ranking(self.catalog, data, plan["ranking"], job)
            elif plan and plan["kind"] == "structure":
                fields = self.context.dictionary.get(data, self.context.audit(data))["fields"]
                profile = inspect_grain(self.catalog, data, fields, job)
                if plan.get("ai"):
                    profile["ai"] = plan["ai"]
                result["grain"] = profile
            elif plan:
                if not plan["specs"]:
                    result["checksOnly"] = True
                result["report"] = {
                    "explanation": plan["explanation"],
                    "limitation": plan["limitation"],
                    "more": [],
                }
                for step in plan["specs"][1:]:
                    job.check()
                    result["report"]["more"].append(
                        {
                            "spec": step,
                            "result": query_engine.execute(self.catalog, data, step, job),
                        }
                    )
            job.check()
            return result
        except Problem:
            if job.cancel.is_set():
                raise Problem("analysis_cancelled", 409) from None
            raise
        except (Cancelled, OSError, ArithmeticError, ValueError) as exc:
            if isinstance(exc, Cancelled) or job.cancel.is_set():
                raise Problem("analysis_cancelled", 409) from None
            raise Problem("analysis_failed", 422) from None
        finally:
            if control:
                control.calculation = None
            with self.lock:
                self.current = None

    def stop(self, token=None):
        with self.lock:
            if self.current and (token is None or token == self.current[0]):
                self.current[1].stop()
                return {"stopped": True}
        return {"stopped": False}

    def start(self, data, body):
        question = body.question.strip()
        if (not question and body.mode != "manual") or (body.spec is not None) != (
            body.mode == "manual"
        ):
            raise Problem("invalid")
        with self.catalog.connection() as db:
            require_current(db, data, body.epoch)
            parent = load(db, data, body.previousId) if body.previousId else None
            if parent and not parent["result"]:
                raise Problem("invalid")
        reason = None
        structure = body.mode.startswith("dictionary") or asks_grain(question)
        ranking = (
            find_ranking(data, question)
            if body.mode in {"auto", "review"} and not structure
            else None
        )
        if body.mode == "manual":
            spec = query_engine.validate(data, body.spec)
        elif structure or ranking:
            spec = query_engine.validate(data, {"metric": "count"})
        else:
            fields = self.context.dictionary.get(data, self.context.audit(data))["fields"]
            spec, reason = query_parse.infer(
                data, question, fields, parent["spec"] if parent else None
            )
            if not reason:
                try:
                    spec = query_engine.validate(data, spec)
                except (Problem, ValidationError):
                    reason = "ambiguous"
        result = None
        if ranking:
            result = self.calculate(
                data, spec, body.requestId, {"kind": "ranking", "ranking": ranking}
            )
        elif not reason and (
            body.mode in {"auto", "manual", "dictionary"} or (body.mode == "review" and structure)
        ):
            plan = {"kind": "structure"} if structure and body.mode != "manual" else None
            result = self.calculate(data, spec, body.requestId, plan)
        key = "q" + new_id()
        with self.catalog.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            require_current(db, data, body.epoch)
            db.execute(
                """INSERT INTO questions(id,projectId,dataset,versionId,previousId,time,question,
                spec,result,reason,source) VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    key,
                    *scope(data),
                    body.previousId,
                    timestamp(),
                    question,
                    encode(spec),
                    encode(result) if result else None,
                    reason,
                    body.mode,
                ),
            )
            return load(db, data, key)

    def run(self, data, key, body):
        with self.catalog.connection() as db:
            require_current(db, data, body.epoch)
            row = load(db, data, key)
            if row["result"]:
                raise Problem("analysis_done", 409)
        plan = None
        if isinstance(body, Run):
            spec = query_engine.validate(data, body.spec)
        elif row["source"].startswith("dictionary") or asks_grain(row["question"]):
            spec = query_engine.validate(data, {"metric": "count"})
            plan = {"kind": "structure"}
        elif ranking := find_ranking(data, row["question"]):
            spec = query_engine.validate(data, {"metric": "count"})
            plan = {"kind": "ranking", "ranking": ranking}
        else:
            if row["reason"]:
                raise Problem("invalid")
            spec = query_engine.validate(data, row["spec"])
        result = self.calculate(data, spec, body.requestId, plan)
        with self.catalog.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            require_current(db, data, body.epoch)
            if not self.finish(db, key, spec, result):
                raise Problem("analysis_done", 409)
            return load(db, data, key)

    @staticmethod
    def finish(db, key, spec, result):
        return db.execute(
            """UPDATE questions SET spec=?, result=?, reason=NULL, time=?
            WHERE id=? AND result IS NULL""",
            (encode(spec), encode(result), timestamp(), key),
        ).rowcount

    def report(self, control, plan):
        data = control.data
        if plan["kind"] == "metrics" and control.job["payload"].get("previous", {}).get("filtered"):
            item = self.get(data, control.job["task"])
            prior = self.get(data, item["previousId"])["spec"]["filters"]
            for step in plan["specs"]:
                extra = [f for f in step["filters"] if f not in prior]
                step["filters"] = prior + extra
                if len(step["filters"]) > 4:
                    raise Problem("analysis_failed")
        spec = (
            plan["specs"][0]
            if plan.get("specs")
            else query_engine.validate(data, {"metric": "count"})
        )
        result = self.calculate(data, spec, control.id, plan, control)
        result["runId"] = control.id
        return spec, result

    def router(self):
        routes = APIRouter(
            prefix="/api/v1/projects/{project_id}/datasets/{dataset_id}/versions/{version_id}/questions"
        )

        def version(project_id: str, dataset_id: str, version_id: int):
            return self.catalog.dataset(project_id, dataset_id, version_id)

        selected = Depends(version)

        @routes.get("")
        def history(data=selected):
            with self.catalog.connection() as db:
                return [
                    dict(r)
                    for r in db.execute(
                        """SELECT id,time,question,previousId,result IS NOT NULL AS ready
                 FROM questions WHERE projectId=? AND dataset=? AND versionId=?
                 AND source NOT IN ('dictionary','dictionary_ai') ORDER BY time DESC,rowid DESC""",
                        scope(data),
                    )
                ]

        @routes.post("")
        def start(body: Question, data=selected):
            return self.start(data, body)

        @routes.get("/dictionary")
        def latest_dictionary(data=selected):
            with self.catalog.connection() as db:
                row = db.execute(
                    """SELECT id FROM questions WHERE projectId=? AND dataset=? AND versionId=?
                    AND json_type(result,'$.grain')='object'
                    ORDER BY time DESC,rowid DESC LIMIT 1""",
                    scope(data),
                ).fetchone()
                return load(db, data, row[0]) if row else None

        @routes.get("/{key}")
        def read(key: str, data=selected):
            return self.get(data, key)

        @routes.post("/{key}/run")
        def run(key: str, body: Run, data=selected):
            return self.run(data, key, body)

        @routes.post("/{key}/local")
        def local(key: str, body: Local, data=selected):
            return self.run(data, key, body)

        @routes.post("/{request_id}/stop")
        def cancel(request_id: str, data=selected):
            return self.stop((*scope(data), request_id))

        @routes.get("/{key}/records")
        def records(
            key: str,
            page: int = Query(1, ge=1, le=20001),
            bucket: int | None = Query(None, ge=0, le=99),
            step: int = Query(0, ge=0, le=3),
            data=selected,
        ):
            item = self.get(data, key)
            result = item["result"]
            if step:
                more = (result or {}).get("report", {}).get("more", [])
                if step > len(more):
                    raise Problem("invalid")
                item = more[step - 1]
                result = item["result"]
            if not result or (bucket is not None and bucket >= len(result["groups"])):
                raise Problem("invalid")
            return query_engine.records(self.catalog, data, item["spec"], bucket, page)

        return routes
