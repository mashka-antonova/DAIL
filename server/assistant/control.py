"""Cancellation, consent and call accounting for a single table-level task."""

import threading
import time

from server.codex.policy import require
from server.core.serialization import dump, fingerprint
from server.projects.metadata import require_current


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
                    require(
                        budget["used"] == 2 and self.info.get("phase") == "interpreting", "budget"
                    )
                    db.execute(
                        """INSERT INTO assistant_allowance VALUES(?,1)
                        ON CONFLICT(task) DO UPDATE SET extra=max(extra,1)""",
                        (self.job["task"],),
                    )
                    budget = self.owner.budget(db, self.job["task"])
                require(budget["used"] < budget["limit"], "budget")
            db.execute(
                "UPDATE assistant_runs SET state='thinking',sent=?,info=? WHERE id=?",
                (self.turn, dump(self.info), self.id),
            )
            self.sent = self.turn
