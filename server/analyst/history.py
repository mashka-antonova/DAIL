"""Read consistent conversation snapshots and bound the history sent to the model."""

import hashlib
import json

from server.core.errors import Problem
from server.core.serialization import fingerprint
from server.projects.metadata import active_datasets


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
    metrics = db.execute(
        "SELECT id,revision FROM business_metrics WHERE project=? ORDER BY id", (project,)
    ).fetchall()
    return fingerprint([tuple(row) for row in tables + fields + metrics])


def data_for(catalog, db, project):
    catalog.project_row(db, project)
    return active_datasets(db, project)


def dialog(db, project, key):
    row = db.execute(
        "SELECT * FROM analyst_dialogs WHERE projectId=? AND id=?", (project, key)
    ).fetchone()
    if not row:
        raise Problem("not_found", 404)
    return row


def message(db, project, key):
    row = db.execute(
        """SELECT m.* FROM analyst_messages m JOIN analyst_dialogs d ON m.dialogId=d.id
           WHERE d.projectId=? AND m.id=?""",
        (project, key),
    ).fetchone()
    if not row:
        raise Problem("not_found", 404)
    return row


def summary(row, current):
    return {
        "id": row["id"],
        "title": row["title"],
        "time": row["time"],
        "stale": json.loads(row["versions"]) != current,
    }


def conversation(db, project, key, tail=None, known=None):
    """Only the last turn can change. Poll from that turn, including any new ones."""
    thread = dialog(db, project, key)
    current = dict(
        db.execute("SELECT id,activeVersionId FROM datasets WHERE projectId=?", (project,))
    )
    info = summary(thread, current)
    cursor = (
        db.execute(
            "SELECT rowid FROM analyst_messages WHERE dialogId=? AND id=?", (key, tail)
        ).fetchone()
        if tail
        else None
    )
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
    return {
        "dialog": info,
        "messages": messages,
        "revision": revision,
        "fromMessage": tail if cursor else None,
    }


def history(db, dialog_id, before=None, *, after=0):
    if not dialog_id:
        return [], []
    # Fetch only the six most recent relevant bodies. Old result tables can
    # dwarf the question text. Retain the last twelve distinct agreements
    # independently, including those outside the six-turn window.
    scope = """FROM analyst_messages WHERE dialogId=? AND state IN ('done','clarify')"""
    args = [dialog_id]
    if after:
        scope += " AND rowid > ?"
        args.append(after)
    if before:
        scope += " AND rowid < (SELECT rowid FROM analyst_messages WHERE id=?)"
        args.append(before)
    agreements = [
        row["memory"]
        for row in db.execute(
            "SELECT memory "
            + scope
            + " AND memory<>'' GROUP BY memory ORDER BY max(rowid) DESC LIMIT 12",
            args,
        )
    ]
    turns = []
    for row in db.execute("SELECT body " + scope + " ORDER BY rowid DESC LIMIT 6", args):
        entry = json.loads(row["body"])
        # Keep a rolling window for the model. The entire dialogue stays available locally.
        turns.append(
            {
                "question": entry["question"],
                "answer": entry["answer"][:1200],
                "method": entry["method"][:600],
                "sql": [q["sql"][:1500] for q in entry["queries"] if q["sql"] and not q["error"]][
                    :3
                ],
            }
        )
    return turns[::-1], agreements[::-1]
