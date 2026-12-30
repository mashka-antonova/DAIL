"""Project conversations, consent and one shared ChatGPT worker for DAIL V."""

import json
import time
from typing import Literal

from fastapi import APIRouter
from pydantic import Field

from server.analyst.history import (
    conversation,
    data_for,
    dialog,
    history,
    message,
    signature,
    summary,
    table_list,
    versions,
)
from server.analyst.metrics import for_prompt, memory_boundary
from server.analyst.plan import HIDDEN, encode, fit_examples, project_context, prompt, shared
from server.analyst.worker import WAIT, Work
from server.codex.policy import Unavailable
from server.core.contracts import Strict
from server.core.errors import Problem
from server.core.identifiers import new_id
from server.tools.metrics import store

BASE = "/api/v1/projects/{project_id}/analyst"


class Ask(Strict):
    depth: Literal["quick", "deep"] = "quick"
    question: str = Field(min_length=1, max_length=2000)
    lang: Literal["ru", "en"]
    focusId: str = Field(pattern=r"^[a-f0-9]{32}$")
    dialogId: str | None = Field(default=None, pattern=r"^d[a-f0-9]{32}$")
    recalculateId: str | None = Field(default=None, pattern=r"^m[a-f0-9]{32}$")


class Confirm(Strict):
    token: str = Field(pattern=r"^[a-f0-9]{32}$")


class Action(Strict):
    action: Literal["stop", "join", "extend", "finish"]


class Analyst:
    def __init__(self, assistant):
        self.owner = assistant
        assistant.analyst = self
        self.catalog = assistant.catalog
        self.waiting = {}
        self.previews = {}
        with self.catalog.connection() as db:
            store.initialize(db)
            db.executescript("""
                CREATE TABLE IF NOT EXISTS analyst_dialogs(
                    id TEXT PRIMARY KEY,projectId TEXT REFERENCES projects(id) ON DELETE CASCADE,
                    title TEXT NOT NULL,time TEXT NOT NULL,versions TEXT NOT NULL);
                CREATE INDEX IF NOT EXISTS analyst_projects ON analyst_dialogs(projectId);
                CREATE TABLE IF NOT EXISTS analyst_messages(
                    id TEXT PRIMARY KEY,dialogId TEXT REFERENCES analyst_dialogs(id) ON DELETE CASCADE,
                    state TEXT NOT NULL, body TEXT NOT NULL,memory TEXT NOT NULL DEFAULT '');
                CREATE INDEX IF NOT EXISTS analyst_thread ON analyst_messages(dialogId);
                UPDATE analyst_messages SET state='error',
                    body=json_set(body,'$.state','error','$.error','interrupted')
                    WHERE state IN ('running','join','extend');
            """)

    def prepare(self, project, body):
        question = body.question.strip()
        if not question or shared(question) == HIDDEN or (body.dialogId and body.recalculateId):
            raise Problem("invalid")
        with self.catalog.connection() as db:
            db.execute("BEGIN")
            sources = data_for(self.catalog, db, project)
            if body.focusId not in versions(sources):
                raise Problem("table_missing", 404)
            marker = signature(db, project)
            thread = body.dialogId
            if thread and summary(dialog(db, project, thread), versions(sources))["stale"]:
                raise Problem("version_changed", 409)
            if body.recalculateId:
                old = message(db, project, body.recalculateId)
                if json.loads(old["body"])["question"] != question:
                    raise Problem("invalid")
                thread = old["dialogId"]
            last = self.head(db, body.dialogId)
            metrics = store.current(db, project)
        tables, hidden = project_context(self.owner.context, sources, body.focusId)
        rules = for_prompt(metrics, sources, tables)
        with self.catalog.connection() as db:
            db.execute("BEGIN")
            if marker != signature(db, project):
                raise Problem("version_changed", 409)
            cutoff = memory_boundary(db, thread, rules)
            turns, agreements = history(db, thread, body.recalculateId, after=cutoff)
        if body.recalculateId:
            # Never reuse previous answers or calculated values across snapshots.
            turns = [{"question": t["question"]} for t in turns]
        context = {
            "lang": body.lang,
            "depth": body.depth,
            "question": question,
            "tables": tables,
            "previous": turns,
            "agreements": agreements,
            "recalculate": bool(body.recalculateId),
        }
        if rules:
            context["businessMetrics"] = rules
        if cutoff:
            context["projectRulesChanged"] = True
        omitted = sum(m["share"] for m in metrics) - len(rules)
        if omitted:
            context["omittedRules"] = omitted
        fit_examples(context)
        return Work(self, project, body, marker, last, sources, hidden, context)

    @staticmethod
    def head(db, key):
        row = db.execute(
            "SELECT id,state FROM analyst_messages WHERE dialogId=? ORDER BY rowid DESC LIMIT 1",
            (key,),
        ).fetchone()
        if row and row["state"] in (*WAIT, "running"):
            raise Problem("assistant_busy", 409)
        return row["id"] if row else None

    def preview(self, project, body):
        task = self.prepare(project, body)
        text, _ = prompt(task.context, task.msg)
        # Keep only request metadata, not copies of examples, credentials or full prompts.
        with self.owner.lock:
            now = time.monotonic()
            self.previews = {k: v for k, v in self.previews.items() if v[0] > now}
            if len(self.previews) >= 32:
                self.previews.pop(next(iter(self.previews)))
            token = new_id()
            self.previews[token] = (now + 600, project, body, task.seal(text))
        return {
            "prompt": text,
            "token": token,
            "tables": task.msg["tables"],
            "depth": body.depth,
            "exampleLimit": task.context.get("exampleLimit", 5),
            "businessMetrics": task.context.get("businessMetrics", []),
            "omittedRules": task.context.get("omittedRules", 0),
            "projectRulesChanged": task.context.get("projectRulesChanged", False),
            "model": task.msg["model"],
            "limit": 3,
        }

    def clear(self, project=None):
        # Called after deletion commits, or when the user turns AI off.
        with self.owner.lock:
            self.previews = {k: v for k, v in self.previews.items() if project and v[1] != project}
            for key, task in list(self.waiting.items()):
                if project is None or project == task.project:
                    task.save("stopped")
                    del self.waiting[key]

    def available(self):
        if not self.owner.enabled:
            raise Problem("assistant_off", 409)
        if self.owner.active or len(self.waiting) >= 16:
            raise Problem("assistant_busy", 409)

    def ask(self, project, token):
        with self.owner.lock:
            self.available()
            item = self.previews.pop(token, None)
        if not item or item[0] <= time.monotonic() or item[1] != project:
            raise Problem("preview_stale", 409)
        task = self.prepare(project, item[2])
        text, _ = prompt(task.context, task.msg)
        if task.seal(text) != item[3]:
            raise Problem("preview_stale", 409)
        with self.owner.lock:
            self.available()
            with self.catalog.connection() as db:
                db.execute("BEGIN IMMEDIATE")
                if (
                    task.marker != signature(db, project)
                    or self.head(db, task.body.dialogId) != task.last
                ):
                    raise Problem("preview_stale", 409)
                if not task.body.dialogId:
                    db.execute(
                        "INSERT INTO analyst_dialogs VALUES (?,?,?,?,?)",
                        (
                            task.thread,
                            project,
                            task.msg["question"][:140],
                            task.msg["time"],
                            encode(versions(task.sources)),
                        ),
                    )
                else:
                    dialog(db, project, task.thread)
                    db.execute(
                        "UPDATE analyst_dialogs SET time=? WHERE id=?",
                        (task.msg["time"], task.thread),
                    )
                db.execute(
                    "INSERT INTO analyst_messages(id,dialogId,state,body) VALUES(?,?,?,?)",
                    (
                        task.id,
                        task.thread,
                        "running",
                        encode(task.msg),
                    ),
                )
            return self.start(task)

    def start(self, task):
        self.owner.active = task
        self.owner.pool.submit(task.run)
        return {"dialogId": task.thread, "id": task.id}

    def action(self, project, key, action):
        with self.owner.lock:
            with self.catalog.connection() as db:
                row = message(db, project, key)
                valid = signature(db, project)
            active = self.owner.active
            if active and active.id == key and action == "stop":
                active.cancel()
                return {"dialogId": row["dialogId"], "id": key}
            task = self.waiting.get(key)
            if not task or row["state"] not in WAIT:
                raise Problem("preview_stale", 409)
            if action in ("finish", "stop") or valid != task.marker:
                try:
                    if action == "finish" and valid == task.marker:
                        task.finish_local()
                    else:
                        task.save("stopped")
                except Unavailable:
                    task.save("stopped")
                del self.waiting[key]
                if action not in ("finish", "stop"):
                    raise Problem("version_changed", 409)
                return {"dialogId": task.thread, "id": key}
            if row["state"] != action:
                raise Problem("version_changed", 409)
            if self.owner.active or not self.owner.enabled:
                raise Problem("assistant_busy" if self.owner.active else "assistant_off", 409)
            if action == "extend":
                task.msg["limit"] += 1
            else:
                task.approved = list(task.msg["links"])
            try:
                task.save("running")
            except Unavailable as e:
                task.save("error", "version_changed")
                raise Problem("version_changed", 409) from e
            finally:
                del self.waiting[key]
            return self.start(task)

    def router(self):
        api = APIRouter(prefix=BASE)

        @api.get("")
        def index(project_id: str):
            with self.catalog.connection() as db:
                db.execute("BEGIN")
                sources = data_for(self.catalog, db, project_id)
                current = versions(sources)
                rows = db.execute(
                    "SELECT * FROM analyst_dialogs WHERE projectId=? ORDER BY time DESC",
                    (project_id,),
                )
                return {
                    "tables": table_list(sources),
                    "dialogs": [summary(r, current) for r in rows],
                }

        @api.get("/dialogs/{key}")
        def read(project_id: str, key: str, tail: str | None = None, known: str | None = None):
            with self.catalog.connection() as db:
                db.execute("BEGIN")
                return conversation(db, project_id, key, tail, known)

        @api.post("/preview")
        def preview(project_id: str, body: Ask):
            return self.preview(project_id, body)

        @api.post("/ask")
        def ask(project_id: str, body: Confirm):
            return self.ask(project_id, body.token)

        @api.post("/messages/{key}/action")
        def change(project_id: str, key: str, body: Action):
            return self.action(project_id, key, body.action)

        return api
