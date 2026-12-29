"""Project conversations, consent and one shared ChatGPT worker for DAIL V."""
import hashlib
import json
import subprocess
import threading
import time
from typing import Literal

from fastapi import APIRouter
from pydantic import Field

from . import codex_transport
from .analyst_mix import FIELDS, mix_breakdown
from .analyst_plan import (DEEP_SCHEMA, HIDDEN, SCHEMA, encode, fit_examples, project_context, prompt,
                           read_decision, render, shared)
from .analyst_sql import Sandbox, SqlError
from .assistant import fingerprint
from .catalog import dataset_info, new_id, timestamp
from .codex_transport import Unavailable, require
from .import_csv import Problem
from .transforms import Strict

BASE = "/api/v1/projects/{project_id}/analyst"
WAIT = ("join", "extend")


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


def table_list(sources):
    return [{k: d[k] for k in ("id", "name", "versionId", "rows", "columns")} for d in sources]


def versions(sources):
    return {d["id"]: d["versionId"] for d in sources}


def signature(db, project):
    tables = db.execute(
        "SELECT id,activeVersionId,epoch FROM datasets WHERE projectId=? ORDER BY id", (project,)
    ).fetchall()
    fields = db.execute(
        """SELECT e.dataset,e.field,e.revision FROM dictionary_entries e
           JOIN datasets d ON d.id=e.dataset WHERE d.projectId=? ORDER BY e.dataset,e.field""",
        (project,),
    ).fetchall()
    return fingerprint([tuple(row) for row in tables + fields])


def data_for(catalog, db, project):
    catalog._project(db, project)
    return [dataset_info(db, dict(row)) for row in db.execute(
        "SELECT * FROM datasets WHERE projectId=? ORDER BY rowid", (project,)
    )]


def dialog(db, project, key):
    row = db.execute("SELECT * FROM analyst_dialogs WHERE projectId=? AND id=?", (project, key)).fetchone()
    if not row:
        raise Problem("not_found", 404)
    return row


def message(db, project, key):
    row = db.execute(
        """SELECT m.* FROM analyst_messages m JOIN analyst_dialogs d ON m.dialogId=d.id
           WHERE d.projectId=? AND m.id=?""", (project, key),
    ).fetchone()
    if not row:
        raise Problem("not_found", 404)
    return row


def summary(row, current):
    return {"id": row["id"], "title": row["title"], "time": row["time"],
            "stale": json.loads(row["versions"]) != current}


def conversation(db, project, key, tail=None, known=None):
    """Only the last turn can change. Poll from that turn, including any new ones."""
    thread = dialog(db, project, key)
    current = dict(db.execute(
        "SELECT id,activeVersionId FROM datasets WHERE projectId=?", (project,)
    ))
    info = summary(thread, current)
    cursor = db.execute(
        "SELECT rowid FROM analyst_messages WHERE dialogId=? AND id=?", (key, tail)
    ).fetchone() if tail else None
    entries = db.execute(
        "SELECT body FROM analyst_messages WHERE dialogId=? AND rowid>=? ORDER BY rowid",
        (key, cursor[0] if cursor else 0),
    )
    messages = []
    revision = last_body = None
    for row in entries:
        body = row[0]
        # An unchanged running turn can already contain large tables. Don't
        # decode, serialize and transmit them on every progress check.
        if cursor and revision is None:
            revision = hashlib.sha256(body.encode()).hexdigest()
            if known == revision:
                continue
        else:
            last_body = body
        messages.append({**json.loads(body), "stale": info["stale"]})
    if last_body is not None:
        revision = hashlib.sha256(last_body.encode()).hexdigest()
    return {"dialog": info, "messages": messages, "revision": revision,
            "fromMessage": tail if cursor else None}


def history(db, dialog_id, before=None):
    if not dialog_id:
        return [], []
    # Fetch only the six most recent relevant bodies. Old result tables can
    # dwarf the question text. Retain the last twelve distinct agreements
    # independently, including those outside the six-turn window.
    scope = """FROM analyst_messages WHERE dialogId=? AND state IN ('done','clarify')"""
    args = [dialog_id]
    if before:
        scope += " AND rowid < (SELECT rowid FROM analyst_messages WHERE id=?)"
        args.append(before)
    agreements = [row["memory"] for row in db.execute(
        "SELECT memory " + scope + " AND memory<>'' GROUP BY memory ORDER BY max(rowid) DESC LIMIT 12",
        args,
    )]
    turns = []
    for row in db.execute(
        "SELECT body " + scope + " ORDER BY rowid DESC LIMIT 6", args
    ):
        entry = json.loads(row["body"])
        # Keep a rolling window for the model. The entire dialogue stays available locally.
        turns.append({"question": entry["question"], "answer": entry["answer"][:1200],
                      "method": entry["method"][:600],
                      "sql": [q["sql"][:1500] for q in entry["queries"] if q["sql"] and not q["error"]][:3]})
    return turns[::-1], agreements[::-1]


class Analyst:
    def __init__(self, assistant):
        self.owner = assistant
        assistant.analyst = self
        self.catalog = assistant.catalog
        self.waiting = {}
        self.previews = {}
        with self.catalog.connection() as db:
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
            turns, agreements = history(db, thread, body.recalculateId)
        if body.recalculateId:
            # Never reuse previous answers or calculated values across snapshots.
            turns = [{"question": t["question"]} for t in turns]
        tables, hidden = project_context(self.owner.context, sources, body.focusId)
        context = {"lang": body.lang, "depth": body.depth, "question": question, "tables": tables,
                   "previous": turns, "agreements": agreements, "recalculate": bool(body.recalculateId)}
        fit_examples(context)
        return Work(self, project, body, marker, last, sources, hidden, context)

    @staticmethod
    def head(db, key):
        row = db.execute(
            "SELECT id,state FROM analyst_messages WHERE dialogId=? ORDER BY rowid DESC LIMIT 1", (key,)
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
        return {"prompt": text, "token": token, "tables": task.msg["tables"],
                "depth": body.depth,
                "exampleLimit": task.context.get("exampleLimit", 5),
                "model": task.msg["model"], "limit": 3}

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
                if task.marker != signature(db, project) or self.head(db, task.body.dialogId) != task.last:
                    raise Problem("preview_stale", 409)
                if not task.body.dialogId:
                    db.execute("INSERT INTO analyst_dialogs VALUES (?,?,?,?,?)", (
                        task.thread, project, task.msg["question"][:140], task.msg["time"],
                        encode(versions(task.sources)),
                    ))
                else:
                    dialog(db, project, task.thread)
                    db.execute("UPDATE analyst_dialogs SET time=? WHERE id=?", (task.msg["time"], task.thread))
                db.execute("INSERT INTO analyst_messages(id,dialogId,state,body) VALUES(?,?,?,?)", (
                    task.id, task.thread, "running", encode(task.msg),
                ))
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
                    "SELECT * FROM analyst_dialogs WHERE projectId=? ORDER BY time DESC", (project_id,)
                )
                return {"tables": table_list(sources), "dialogs": [summary(r, current) for r in rows]}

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


class Work:
    """One user-approved question. SQL never runs in the project catalog."""

    def __init__(self, service, project, body, marker, last, sources, hidden, context):
        self.service, self.catalog = service, service.catalog
        self.project, self.body = project, body
        self.marker, self.last = marker, last
        self.sources, self.hidden, self.context = sources, hidden, context
        self.schema = DEEP_SCHEMA if body.depth == "deep" else SCHEMA
        self.timeout = 120 if body.depth == "deep" else 60
        self.thread = body.dialogId or "d" + new_id()
        self.id = "m" + new_id()
        self.msg = {
            "id": self.id, "question": context["question"], "time": timestamp(), "lang": body.lang,
            "depth": body.depth,
            "state": "running", "phase": "planning", "calls": 0, "limit": 3,
            "model": codex_transport.MODEL, "tables": table_list(sources),
            "answer": "", "limitations": [], "method": "", "next": [], "queries": [],
            "links": [], "error": None,
        }
        self.approved = []
        self.memory = ""
        self.account = None
        self.stop = threading.Event()
        self.checked = self.start = 0.0
        self.info = {}
        self.tokens = 0
        self.turn = 0

    def seal(self, text):
        return fingerprint([self.project, self.marker, self.last, text, self.schema,
                            codex_transport.MODEL, codex_transport.EFFORT])

    def cancel(self):
        self.stop.set()

    def remaining(self):
        return max(.01, self.timeout - (time.monotonic() - self.start))

    def check(self, force=False):
        require(not self.stop.is_set(), "stopped")
        now = time.monotonic()
        require(now - self.start < self.timeout, "timeout")
        if force or now - self.checked >= .5:
            with self.catalog.connection() as db:
                require(signature(db, self.project) == self.marker, "version_changed")
            self.checked = now

    def save(self, state="running", error=None):
        with self.catalog.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            if state not in ("stopped", "error"):
                require(not self.stop.is_set(), "stopped")
                require(signature(db, self.project) == self.marker, "version_changed")
            self.msg.update(state=state, error=error)
            if self.info:
                # Only expose provider diagnostics that are safe to display.
                self.msg["info"] = {k: self.info[k] for k in ("model", "effort", "windows", "quota")
                                    if k in self.info}
                if self.tokens:
                    self.msg["info"]["tokens"] = self.tokens
            if self.memory and state in ("done", "clarify"):
                self.msg["agreement"] = self.memory
            db.execute("UPDATE analyst_messages SET state=?,body=?,memory=? WHERE id=?",
                       (state, encode(self.msg), self.memory, self.id))

    def sending(self):
        # Called by the existing ChatGPT-only CLI adapter after authentication,
        # isolation and rate limit checks, immediately before turn/start.
        self.check(True)
        with self.service.owner.lock:
            require(self.service.owner.enabled and self.service.owner.active is self, "stopped")
            require(self.msg["calls"] + 1 == self.turn <= self.msg["limit"], "budget")
            self.msg["calls"] = self.turn
            self.save()

    def finish_local(self):
        self.msg["queries"] = [q for q in self.msg["queries"] if not q.get("pending")]
        has_data = any(not q["error"] for q in self.msg["queries"])
        self.msg["answer"] = (
            "Показаны только выполненные расчёты. Исследование завершено без вывода ИИ."
            if self.body.lang == "ru" else "Only completed calculations are shown. No AI conclusion."
        )
        self.save("done" if has_data else "stopped")

    def calculate(self):
        self.start = time.monotonic()
        self.msg["phase"] = "calculating"
        self.save()
        sources = {f"t{i}": self.catalog.snapshot(d) for i, d in enumerate(self.sources, 1)}
        pending = [q for q in self.msg["queries"] if q.get("pending")]
        headings = {table["table"]: {cid: field["name"] for cid, field in table["columns"].items()}
                    for table in self.context["tables"]}
        with Sandbox(sources, self.check, hidden=self.hidden, headings=headings) as box:
            # First validate the entire batch and show all new relationships.
            # Only a separate, explicit action can authorize their use.
            for q in pending:
                try:
                    for link in box.inspect(q["sql"]):
                        if link not in self.msg["links"]:
                            self.msg["links"].append(link)
                except SqlError as exc:
                    q.update(error=str(exc), pending=False)
            if self.msg["links"] != self.approved:
                return "join"
            for q in pending:
                if not q["pending"]:
                    continue
                try:
                    q.update(box.execute(q["sql"]))
                except SqlError as exc:
                    q["error"] = str(exc)
                q["pending"] = False
                if self.body.depth == "deep" and q["columns"] == FIELDS:
                    ru = self.body.lang == "ru"
                    q["displayColumns"] = (["Период", "Группа", "События", "База расчёта"] if ru else
                                           ["Period", "Group", "Events", "Eligible"])
                    source = self.msg["queries"].index(q) + 1
                    extra = mix_breakdown(q, source, self.body.lang)
                    if extra:
                        self.msg["queries"].append(extra)
                self.save()
        return None

    def work(self):
        msg = self.msg
        while True:
            if any(q.get("pending") for q in msg["queries"]):
                if self.calculate() == "join":
                    return "join"
            if msg["calls"] >= msg["limit"]:
                return "extend"
            self.start = time.monotonic()
            self.check(True)
            self.turn = msg["calls"] + 1
            msg["phase"] = "planning" if self.turn == 1 else (
                "interpreting" if self.turn >= msg["limit"] else "reviewing")
            self.info = {}
            self.save()
            text, results = prompt(self.context, msg)
            try:
                raw = codex_transport.invoke(self, text, self.schema)
            finally:
                self.tokens += self.info.get("tokens", 0)
            self.check(True)
            require(msg["calls"] == self.turn, "protocol")
            for query, packet in zip(msg["queries"], results, strict=True):
                query["sentRows"] = len(packet["rows"])
            choice = read_decision(raw, results, self.body.depth)
            if choice.memory and shared(choice.memory) != HIDDEN:
                self.memory = choice.memory
            if choice.kind != "query":
                msg.update(render(choice, results, msg["lang"]))
                return "clarify" if choice.kind == "clarify" else "done"
            if choice.method:
                msg["method"] = choice.method
            seen = {q["sql"].strip() for q in msg["queries"]}
            for item in choice.queries:
                sql = item.sql.strip()
                require(sql not in seen and len(seen) < 24, "invalid_reply")
                seen.add(sql)
                msg["queries"].append({
                    **item.model_dump(), "columns": [], "rows": [], "truncated": False,
                    "pending": True, "error": None,
                })

    def run(self):
        error = None
        state = "error"
        try:
            state = self.work()
        except Unavailable as e:
            error = str(e)
        except Problem as e:
            error = e.code
        except SqlError:
            error = "sql"
        except subprocess.TimeoutExpired:
            error = "timeout"
        except OSError:
            error = "disconnected"
        except Exception:  # noqa: BLE001 - never log user data or process error details
            error = "protocol"
        finally:
            with self.service.owner.lock:
                try:
                    if self.stop.is_set() or error == "stopped":
                        state, error = "stopped", None
                    if state == "error":
                        self.msg["queries"] = [q for q in self.msg["queries"] if not q.get("pending")]
                    self.save(state, error)
                    if state in WAIT:
                        self.service.waiting[self.id] = self
                except Unavailable:
                    self.save("error", "version_changed")
                finally:
                    self.service.owner.active = None
