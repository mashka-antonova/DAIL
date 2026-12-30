"""Run one consented question, enforcing the call budget and pinned table versions."""

import subprocess
import threading
import time

from server.analyst.history import signature, table_list
from server.analyst.mix import FIELDS, mix_breakdown
from server.analyst.plan import (
    HIDDEN,
    decision_schema,
    encode,
    prompt,
    read_decision,
    render,
    shared,
)
from server.analyst.sql.plan import SqlError
from server.analyst.sql.sandbox import Sandbox
from server.codex import transport as codex_transport
from server.codex.policy import Unavailable, require
from server.core.errors import Problem
from server.core.identifiers import new_id, timestamp
from server.core.serialization import fingerprint

WAIT = ("join", "extend")


class Work:
    """One user-approved question. SQL never runs in the project catalog."""

    def __init__(self, service, project, body, marker, last, sources, hidden, context):
        self.service, self.catalog = service, service.catalog
        self.project, self.body = project, body
        self.marker, self.last = marker, last
        self.sources, self.hidden, self.context = sources, hidden, context
        self.has_rules = bool(context.get("businessMetrics"))
        self.schema = decision_schema(body.depth, self.has_rules)
        self.timeout = 120 if body.depth == "deep" else 60
        self.thread = body.dialogId or "d" + new_id()
        self.id = "m" + new_id()
        self.msg = {
            "id": self.id,
            "question": context["question"],
            "time": timestamp(),
            "lang": body.lang,
            "depth": body.depth,
            "state": "running",
            "phase": "planning",
            "calls": 0,
            "limit": 3,
            "model": codex_transport.MODEL,
            "tables": table_list(sources),
            "answer": "",
            "limitations": [],
            "method": "",
            "next": [],
            "queries": [],
            "links": [],
            "error": None,
        }
        if context.get("businessMetrics"):
            self.msg["businessMetrics"] = context["businessMetrics"]
        self.approved = []
        self.memory = ""
        self.account = None
        self.stop = threading.Event()
        self.checked = self.start = 0.0
        self.info = {}
        self.tokens = 0
        self.turn = 0

    def seal(self, text):
        return fingerprint(
            [
                self.project,
                self.marker,
                self.last,
                text,
                self.schema,
                codex_transport.MODEL,
                codex_transport.EFFORT,
            ]
        )

    def cancel(self):
        self.stop.set()

    def remaining(self):
        return max(0.01, self.timeout - (time.monotonic() - self.start))

    def check(self, force=False):
        require(not self.stop.is_set(), "stopped")
        now = time.monotonic()
        require(now - self.start < self.timeout, "timeout")
        if force or now - self.checked >= 0.5:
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
                self.msg["info"] = {
                    k: self.info[k]
                    for k in ("model", "effort", "windows", "quota")
                    if k in self.info
                }
                if self.tokens:
                    self.msg["info"]["tokens"] = self.tokens
            if self.memory and state in ("done", "clarify"):
                self.msg["agreement"] = self.memory
            db.execute(
                "UPDATE analyst_messages SET state=?,body=?,memory=? WHERE id=?",
                (state, encode(self.msg), self.memory, self.id),
            )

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
            if self.body.lang == "ru"
            else "Only completed calculations are shown. No AI conclusion."
        )
        self.save("done" if has_data else "stopped")

    def calculate(self):
        self.start = time.monotonic()
        self.msg["phase"] = "calculating"
        self.save()
        sources = {f"t{i}": self.catalog.snapshot(d) for i, d in enumerate(self.sources, 1)}
        pending = [q for q in self.msg["queries"] if q.get("pending")]
        headings = {
            table["table"]: {cid: field["name"] for cid, field in table["columns"].items()}
            for table in self.context["tables"]
        }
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
                    q["displayColumns"] = (
                        ["Период", "Группа", "События", "База расчёта"]
                        if ru
                        else ["Period", "Group", "Events", "Eligible"]
                    )
                    source = self.msg["queries"].index(q) + 1
                    extra = mix_breakdown(q, source, self.body.lang)
                    if extra:
                        self.msg["queries"].append(extra)
                self.save()
        return None

    def work(self):
        msg = self.msg
        while True:
            pending = any(q.get("pending") for q in msg["queries"])
            if pending and self.calculate() == "join":
                return "join"
            if msg["calls"] >= msg["limit"]:
                return "extend"
            self.start = time.monotonic()
            self.check(True)
            self.turn = msg["calls"] + 1
            msg["phase"] = (
                "planning"
                if self.turn == 1
                else ("interpreting" if self.turn >= msg["limit"] else "reviewing")
            )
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
            choice = read_decision(raw, results, self.body.depth, rules=self.has_rules)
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
                msg["queries"].append(
                    {
                        **item.model_dump(),
                        "columns": [],
                        "rows": [],
                        "truncated": False,
                        "pending": True,
                        "error": None,
                    }
                )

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
                        self.msg["queries"] = [
                            q for q in self.msg["queries"] if not q.get("pending")
                        ]
                    self.save(state, error)
                    if state in WAIT:
                        self.service.waiting[self.id] = self
                except Unavailable:
                    self.save("error", "version_changed")
                finally:
                    self.service.owner.active = None
