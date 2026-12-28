"""Version-scoped consent, conversation, budget ledger and the single Codex worker."""

import hashlib
import json
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import Field

from . import codex_transport
from .assistant_context import ContextRequest
from .assistant_reply import SCHEMA, Strict, prompt, sample, validate_reply
from .catalog import new_id, timestamp
from .codex_transport import Unavailable, require
from .import_csv import Problem
from .interpretation import INSTRUCTIONS, INTERPRETATION_SCHEMA, evidence_for
from .query_advice import QUERY_SCHEMA, query_prompt, read_query
from .report_agent import (
    DEEP_SCHEMA, RANKING_SCHEMA, RESEARCH_SCHEMA, REPORT_SCHEMA, read_report, report_prompt,
)
from .report_review import REVIEW_GUIDE, REVIEW_SCHEMA, extend_report, read_review, review_prompt
from .versions import require_current

V = "/api/v1/projects/{project_id}/datasets/{dataset_id}/versions/{version_id}"
RUNNING = ("checking", "thinking")


def dump(data):
    return json.dumps(data, ensure_ascii=False, sort_keys=True, allow_nan=False)


def fingerprint(data):
    return hashlib.sha256(dump(data).encode()).hexdigest()


class Preview(Strict):
    context: ContextRequest
    purpose: Literal["plan", "explain", "query", "report"]
    titles: bool = False
    interpret: bool = False
    deep: bool = False


class Send(Preview):
    token: str = Field(pattern="^[0-9a-f]{32}$")


class Change(Strict):
    enabled: bool


class Confirm(Strict):
    token: str = Field(pattern="^[0-9a-f]{32}$")


class Decision(Strict):
    accept: bool


def task_key(task):
    return fingerprint(
        [
            task["revision"],
            [
                s["run"]["id"] if s.get("run") and s["status"] == "done" else None
                for s in task["steps"]
            ],
        ]
    )


def unpack(row):
    return {
        **row,
        "info": json.loads(row["info"]),
        "reply": json.loads(row["reply"]) if row["reply"] else None,
    }


class Control:
    def __init__(self, owner, key, data, job):
        self.owner, self.id, self.data, self.job = owner, key, data, job
        self.stop = threading.Event()
        self.started = self.start = time.monotonic()
        self.info = {}
        if job and job.get("turns") == 3:
            self.info["deep"] = True
        self.sent = 0
        self.account = None
        self.turn = 1
        self.checked = 0
        self.calculation = None

    def cancel(self):
        self.stop.set()
        job = self.calculation
        if job:
            job.stop()

    def phase(self, phase):
        self.check(True)
        self.info["phase"] = phase
        with self.owner.catalog.connection() as db:
            db.execute("UPDATE assistant_runs SET info=? WHERE id=?", (dump(self.info), self.id))

    def remaining(self):
        return max(0.01, 60 - (time.monotonic() - self.start))

    def check(self, force=False):
        require(not self.stop.is_set(), "stopped")
        now = time.monotonic()
        require(now - self.start < 60, "timeout")
        if self.data and (force or now - self.checked >= 0.5):
            self.checked = now
            data = self.data
            current = self.owner.catalog.dataset(data["projectId"], data["id"])
            require(
                current["epoch"] == data["epoch"] and current["versionId"] == data["versionId"],
                "version_changed",
            )
            task = self.owner.target(data, self.job["task"])
            require(
                task["active"]
                and task["status"] not in ("running", "stale")
                and task_key(task) == self.job["stamp"],
                "version_changed",
            )

    def sending(self):
        self.check(True)
        if self.data:
            _, again = self.owner.prepare(self.data, self.job["review"])
            require(again and again["signature"] == self.job["signature"], "version_changed")
            self.check(True)
        with self.owner.lock, self.owner.catalog.connection() as db:
            db.execute("begin immediate")
            if self.data:
                require_current(db, self.data, self.data["epoch"])
            require(not self.stop.is_set() and self.owner.enabled, "stopped")
            require(self.sent + 1 == self.turn <= self.job.get("turns", 1), "budget")
            if self.data:
                budget = self.owner.budget(db, self.job["task"])
                if self.turn == 3:
                    # The reviewed extra call is not a transferable allowance.
                    # Record it only when the extra check produced usable facts.
                    require(budget["used"] == 2 and self.info.get("phase") == "interpreting", "budget")
                    db.execute("""INSERT INTO assistant_allowance VALUES(?,1)
                        ON CONFLICT(task) DO UPDATE SET extra=max(extra,1)""", (self.job["task"],))
                    budget = self.owner.budget(db, self.job["task"])
                require(budget["used"] < budget["limit"], "budget")
            db.execute(
                "UPDATE assistant_runs SET state='thinking',sent=?,info=? WHERE id=?",
                (self.turn, dump(self.info), self.id),
            )
            self.sent = self.turn


class Assistant:
    def __init__(self, catalog, studies, context):
        self.catalog, self.studies, self.context = catalog, studies, context
        self.enabled = False
        self.cli = None
        self.cli_error = None
        self.lock = threading.RLock()
        self.pending = {}
        self.active = None
        self.analyst = None
        self.pool = ThreadPoolExecutor(1, thread_name_prefix="dail-assistant")
        with catalog.connection() as db:
            db.executescript("""
            CREATE TABLE IF NOT EXISTS assistant_runs(
                id TEXT PRIMARY KEY,dataset TEXT REFERENCES datasets(id),versionId INTEGER,
                task TEXT, revision INTEGER, stamp TEXT, signature TEXT, time TEXT NOT NULL,
                purpose TEXT NOT NULL, question TEXT NOT NULL, section TEXT, auditId TEXT, state TEXT NOT NULL,
                sent INTEGER NOT NULL DEFAULT 0, info TEXT NOT NULL DEFAULT '{}', reply TEXT,
                error TEXT, decision TEXT, decisionTime TEXT);
            CREATE INDEX IF NOT EXISTS assistant_history ON assistant_runs(dataset,versionId,task);
            CREATE TABLE IF NOT EXISTS assistant_allowance(
                task TEXT PRIMARY KEY, extra INTEGER NOT NULL DEFAULT 0);
            UPDATE assistant_runs SET state='error',error='interrupted' WHERE state IN ('checking','thinking');
            """)

    def shutdown(self):
        self.toggle(False)
        self.pool.shutdown(wait=True)

    def toggle(self, enabled):
        with self.lock:
            self.cli_error = None
            if enabled and not self.enabled:
                try:
                    _, self.cli = codex_transport.check_cli()
                except Unavailable as e:
                    self.cli_error = str(e)
                except (
                    OSError,
                    ValueError,
                    KeyError,
                    TypeError,
                    AttributeError,
                    subprocess.SubprocessError,
                ):
                    self.cli_error = "cli_version"
            self.enabled = enabled and self.cli_error is None
            if not enabled:
                self.cli = None
                self.pending.clear()
                if self.active:
                    self.active.cancel()
                if self.analyst:
                    self.analyst.clear()
            return self.settings()

    def settings(self):
        with self.lock, self.catalog.connection() as db:
            latest = db.execute(
                "SELECT id FROM assistant_runs WHERE dataset IS NULL ORDER BY rowid DESC LIMIT 1"
            ).fetchone()
            return {
                "enabled": self.enabled,
                "cli": self.cli,
                "cliError": self.cli_error,
                "busy": self.active is not None,
                "probe": latest[0] if latest else None,
            }

    def token(self, signature):
        with self.lock:
            now = time.monotonic()
            self.pending = {k: v for k, v in self.pending.items() if v[1] > now}
            if len(self.pending) >= 128:
                self.pending.pop(next(iter(self.pending)))
            key = new_id()
            self.pending[key] = (signature, now + 600)
            return key

    def target(self, data, key):
        if key.startswith("q"):
            return self.context.questions.target(data, key)
        return self.studies.get(data, key)

    def prepare(self, data, body):
        c = body.context
        if not c.taskId or (body.deep and not body.interpret):
            raise Problem("invalid")
        with self.catalog.connection() as db:
            require_current(db, data, data["epoch"])
        task = self.target(data, c.taskId)
        if body.purpose == "report":
            if c.section != "analysis" or task["revision"] != 1:
                raise Problem("preview_stale", 409)
            if body.deep and self.context.questions.get(data, c.taskId)["source"].startswith("dictionary"):
                raise Problem("invalid")
        elif body.titles or body.interpret or body.deep:
            raise Problem("invalid")
        elif c.section == "analysis":
            if body.purpose != ("query" if task["revision"] == 1 else "explain"):
                if isinstance(body, Send):
                    raise Problem("preview_stale", 409)
                raise Problem("invalid")
        elif body.purpose == "query":
            raise Problem("invalid")
        if task["status"] == "running":
            raise Problem("assistant_busy", 409)
        result = (
            self.context.report(data, c, body.titles)
            if body.purpose == "report" else self.context.build(data, c)
        )
        if result["blocked"]:
            return result, None
        if body.purpose == "report":
            if "rankLimit" in result["payload"]:
                # Results include local category labels. No review or interpretation turn.
                body = body.model_copy(update={"deep": False, "interpret": False})
                schema = RANKING_SCHEMA
            else:
                schema = DEEP_SCHEMA if body.deep else RESEARCH_SCHEMA if body.interpret else REPORT_SCHEMA
            text = report_prompt(result["payload"], body.interpret, body.deep)
        elif body.purpose == "query":
            schema, text = QUERY_SCHEMA, query_prompt(result["payload"])
        else:
            schema, text = SCHEMA, prompt(result["payload"], body.purpose)
        if len(text.encode()) > 64000:
            raise Problem("size_limit")
        stamp = task_key(task)
        consent = [data["id"], data["versionId"], c.model_dump(), body.titles, stamp, text, schema,
                   codex_transport.MODEL, codex_transport.EFFORT]
        if body.interpret:
            consent.extend([INTERPRETATION_SCHEMA, "aggregate-evidence-v2"])
        if body.deep:
            consent.append(REVIEW_SCHEMA)
        signature = fingerprint(consent)
        job = {
            "task": c.taskId,
            "revision": task["revision"],
            "stamp": stamp,
            "signature": signature,
            "review": body,
            "schema": schema,
            "section": c.section,
            "auditId": c.auditId,
            "question": c.question,
            "purpose": body.purpose,
            "text": text,
            "payload": result["payload"],
            "turns": 3 if body.deep else 2 if body.interpret else 1,
        }
        return result, job

    def preview(self, data, body):
        result, job = self.prepare(data, body)
        return {
            **result,
            "prompt": job["text"] if job else "",
            **({"interpretationPrompt": INSTRUCTIONS} if job and job["turns"] >= 2 else {}),
            **({"reviewPrompt": REVIEW_GUIDE} if job and job["turns"] == 3 else {}),
            "token": self.token(fingerprint([job["signature"], data["epoch"]])) if job else "",
        }

    def budget(self, db, task):
        row = db.execute("SELECT extra FROM assistant_allowance WHERE task=?", (task,)).fetchone()
        used = (
            db.execute("SELECT sum(sent) FROM assistant_runs WHERE task=?", (task,)).fetchone()[0]
            or 0
        )
        return {"used": used, "limit": 2 + (row[0] if row else 0)}

    def submit(self, data, job, token):
        if not job:
            raise Problem("invalid")
        signature = fingerprint([job["signature"], data["epoch"]]) if data else job["signature"]
        with self.lock, self.catalog.connection() as db:
            if not self.enabled:
                raise Problem("assistant_off", 409)
            if self.active:
                raise Problem("assistant_busy", 409)
            consent, expires = self.pending.pop(token, (None, 0))
            if consent != signature or expires <= time.monotonic():
                raise Problem("preview_stale", 409)
            db.execute("begin immediate")
            if data:
                require_current(db, data, data["epoch"])
                match = db.execute(
                    """SELECT id FROM assistant_runs WHERE task=? AND signature=? AND state='done' ORDER BY rowid DESC LIMIT 1""",
                    (job["task"], job["signature"]),
                ).fetchone()
                if match:
                    return {"id": match[0], "cached": True}
                budget = self.budget(db, job["task"])
                if job["turns"] == 3:
                    if budget["used"]:
                        raise Problem("assistant_budget", 409)
                elif budget["used"] + job["turns"] > budget["limit"]:
                    raise Problem("assistant_budget", 409)
            key = new_id()
            db.execute(
                """INSERT INTO assistant_runs(id,dataset,versionId,task,revision,stamp,signature,time,purpose,question,section,auditId,state)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'checking')""",
                (
                    key,
                    data["id"] if data else None,
                    data["versionId"] if data else None,
                    job.get("task"),
                    job.get("revision"),
                    job.get("stamp"),
                    job["signature"],
                    timestamp(),
                    job["purpose"],
                    job["question"],
                    job.get("section"),
                    job.get("auditId"),
                ),
            )
            db.commit()
            self.active = Control(self, key, data, job)
            self.pool.submit(self.worker, self.active)
            return {"id": key, "cached": False}

    @staticmethod
    def continuation(control, phase, prompt, schema):
        require(prompt and len(prompt.encode()) <= 64000, "withheld")
        control.phase(phase)
        previous = control.info
        control.info = {"phase": phase, "deep": control.job["turns"] == 3}
        control.turn += 1
        control.start = time.monotonic()
        try:
            raw = codex_transport.invoke(control, prompt, schema)
            control.check(True)
            return raw
        finally:
            # Each turn has its own sandbox and usage counter but the same login.
            if "tokens" in previous:
                control.info["tokens"] = previous["tokens"] + control.info.get("tokens", 0)
            control.info["planningModel"] = previous.get("planningModel", previous.get("model"))

    def interpret(self, control, report):
        evidence = evidence_for(self.context, control, *report)
        try:
            review = review_prompt(evidence, report) if control.job["turns"] == 3 else None
            offset = 0
            if review:
                raw = self.continuation(control, "reviewing", review, REVIEW_SCHEMA)
                plan, decision = read_review(raw, evidence, control.data, report)
                if not plan:
                    report[1]["insight"] = decision
                    return report
                control.phase("deepening")
                report, offset = extend_report(
                    self.context.questions, control, report, plan, decision, evidence
                )
                extra = [f["id"] for f in evidence.facts[offset:]]
                require(extra, "withheld")
                prompt = evidence.prompt(additionalFacts=extra)
            else:
                prompt = evidence.prompt()
            raw = self.continuation(control, "interpreting", prompt, INTERPRETATION_SCHEMA)
            report[1]["insight"] = evidence.read(raw, since=offset)
            return report
        except Unavailable as exc:
            fallback = str(exc)
            if fallback in ("stopped", "version_changed"):
                raise
        except Problem as exc:
            if exc.code not in ("analysis_busy", "analysis_failed", "storage"):
                raise
            fallback = exc.code
        except subprocess.TimeoutExpired:
            fallback = "timeout"
        except OSError:
            fallback = "disconnected"
        except (KeyError, ValueError, TypeError, AttributeError):
            fallback = "protocol"
        report[1]["insight"] = {"answer": "", "limitation": "", "evidence": [], "fallback": fallback}
        control.info["interpretationError"] = fallback
        return report

    def worker(self, control):
        job = control.job
        error = reply = None
        report = None
        try:
            if job["purpose"] == "report":
                control.phase("planning")
            raw = codex_transport.invoke(control, job["text"], job.get("schema", SCHEMA))
            control.check(True)
            if job["purpose"] == "report":
                interpret = job["turns"] >= 2
                plan = read_report(raw, job["payload"], control.data, interpret)
                if plan["kind"] == "clarification":
                    reply = plan
                else:
                    control.phase("calculating")
                    report = self.context.questions.report(control, plan)
                    control.check(True)
                    if interpret and plan["kind"] != "ranking":
                        report = self.interpret(control, report)
                    reply = {"kind": "report"}
            elif job["purpose"] == "query":
                reply = read_query(raw, job["payload"], control.data)
            else:
                reply = validate_reply(
                    raw,
                    job["payload"],
                    job["purpose"],
                    self.studies if control.data else None,
                    control.data,
                )
            control.info["valid"] = True
        except Unavailable as e:
            error = str(e)
        except Problem as exc:
            error = exc.code if exc.code in ("analysis_busy", "analysis_failed", "storage") else "version_changed"
        except subprocess.TimeoutExpired:
            error = "timeout"
        except OSError:
            error = "disconnected"
        except Exception:  # noqa: BLE001 - never expose subprocess or private payload details
            error = "protocol"
        finally:
            control.info["durationMs"] = round(1000 * (time.monotonic() - control.started))
            with self.lock:
                try:
                    with self.catalog.connection() as db:
                        db.execute("begin immediate")
                        if control.data:
                            try:
                                require_current(db, control.data, control.data["epoch"])
                            except Problem:
                                error = "version_changed"
                        if control.stop.is_set():
                            error = "stopped"
                        if report and not error and not self.context.questions.finish(db, job["task"], *report):
                            error = "version_changed"
                        state = "cancelled" if error == "stopped" else "error" if error else "done"
                        quota_error = error or control.info.get("interpretationError")
                        if quota_error == "quota_empty":
                            control.info["quota"] = False
                        elif quota_error == "quota_unknown":
                            control.info.pop("quota", None)
                        db.execute(
                            "UPDATE assistant_runs SET state=?, info=?, reply=?,error=? WHERE id=?",
                            (
                                state,
                                dump(control.info),
                                dump(reply) if not error else None,
                                error,
                                control.id,
                            ),
                        )
                finally:
                    self.active = None

    def read(self, data, key, stop=False):
        with self.lock, self.catalog.connection() as db:
            row = db.execute(
                "SELECT * FROM assistant_runs WHERE id=? AND dataset IS ? AND versionId IS ?",
                (key, data["id"] if data else None, data["versionId"] if data else None),
            ).fetchone()
            if not row:
                raise Problem("not_found", 404)
            if stop and self.active and self.active.id == key:
                self.active.cancel()
            return unpack(row)

    def history(self, data, task):
        target = self.target(data, task)
        stamp = task_key(target)
        with self.catalog.connection() as db:
            rows = db.execute(
                "SELECT * FROM assistant_runs WHERE dataset=? AND versionId=? AND task=? ORDER BY rowid",
                (data["id"], data["versionId"], task),
            )
            return {
                **self.budget(db, task),
                "runs": [
                    {**unpack(r), "stale": not target["active"] or r["stamp"] != stamp}
                    for r in rows
                ],
            }

    def decide(self, data, key, body):
        with self.lock:
            row = self.read(data, key)
            if row["purpose"] == "report" or row["state"] != "done" or row["decision"]:
                raise Problem("invalid", 409)
            task = self.target(data, row["task"])
            if (
                not task["active"]
                or task["status"] in ("running", "stale")
                or row["stamp"] != task_key(task)
            ):
                raise Problem("version_changed", 409)
            if body.accept and row["reply"]["plan"]:
                self.studies.propose(data, row["task"], row["reply"]["plan"], row["revision"])
            with self.catalog.connection() as db:
                db.execute(
                    "UPDATE assistant_runs SET decision=?,decisionTime=? WHERE id=?",
                    ("accepted" if body.accept else "rejected", timestamp(), key),
                )
            return {"saved": True}

    def router(self):
        routes = APIRouter()

        def version(project_id: str, dataset_id: str, version_id: int):
            return self.catalog.dataset(project_id, dataset_id, version_id)

        scope = Depends(version)

        @routes.get("/api/v1/assistant")
        def settings():
            return self.settings()

        @routes.post("/api/v1/assistant")
        def toggle(body: Change):
            return self.toggle(body.enabled)

        def demo():
            payload = sample()
            return {
                "purpose": "plan",
                "question": payload["question"],
                "payload": payload,
                "text": dump(payload),
                "signature": fingerprint([payload, SCHEMA]),
            }

        @routes.post("/api/v1/assistant/test-preview")
        def test_preview():
            job = demo()
            return {"prompt": job["text"], "token": self.token(job["signature"])}

        @routes.post("/api/v1/assistant/test")
        def test(body: Confirm):
            return self.submit(None, demo(), body.token)

        @routes.get("/api/v1/assistant/test/{key}")
        def probe(key: str):
            return self.read(None, key)

        @routes.post("/api/v1/assistant/test/{key}/stop")
        def cancel(key: str):
            return self.read(None, key, True)

        @routes.post(V + "/agent-preview")
        def preview(body: Preview, data=scope):
            return self.preview(data, body)

        @routes.post(V + "/agent-runs")
        def send(body: Send, data=scope):
            return self.submit(data, self.prepare(data, body)[1], body.token)

        @routes.get(V + "/agent-runs")
        def history(task: str, data=scope):
            return self.history(data, task)

        @routes.get(V + "/agent-runs/{key}")
        def get(key: str, data=scope):
            return self.read(data, key)

        @routes.post(V + "/agent-runs/{key}/stop")
        def stop(key: str, data=scope):
            return self.read(data, key, True)

        @routes.post(V + "/agent-runs/{key}/decision")
        def decide(key: str, body: Decision, data=scope):
            return self.decide(data, key, body)

        @routes.post(V + "/investigations/{task}/extend")
        def increase(task: str, data=scope):
            self.target(data, task)
            with self.lock, self.catalog.connection() as db:
                db.execute("begin immediate")
                require_current(db, data, data["epoch"])
                b = self.budget(db, task)
                if b["used"] < b["limit"]:
                    raise Problem("invalid", 409)
                db.execute(
                    """INSERT INTO assistant_allowance VALUES(?,1)
                ON CONFLICT(task) DO UPDATE SET extra=extra+1""",
                    (task,),
                )
                return self.budget(db, task)

        return routes
