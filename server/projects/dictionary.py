"""Local field annotations. The immutable source order is the stable column key in DAIL III."""

from typing import Literal

from pydantic import Field

from server.core.contracts import Column, Strict
from server.core.errors import Problem
from server.core.identifiers import timestamp
from server.projects.import_csv import read_page
from server.projects.metadata import require_current
from server.quality.formats import identifier, recognize, words

Semantic = Literal[
    "unknown",
    "identifier",
    "category",
    "numeric",
    "monetary_amount",
    "quantity",
    "percentage",
    "date",
    "datetime",
    "boolean",
    "geography",
    "text",
]
TYPES = {
    "integer",
    "decimal",
    "money",
    "percent",
    "date",
    "datetime",
    "time",
    "boolean",
    "mixed",
    "unknown",
    "text",
}
SAMPLE = 256


class Annotation(Strict):
    label: str = Field("", max_length=120)
    semantic: Semantic = "unknown"
    description: str = Field("", max_length=500)
    unit: str = Field("", max_length=50)
    role: str = Field("", max_length=100)
    share: bool = False


class Update(Strict):
    columnId: Column
    revision: int = Field(ge=0)
    epoch: int = Field(ge=0)
    card: Annotation


def alias(index):
    return f"column_{index + 1:02d}"


def sampled(column):
    values = {v.strip() for v in column if v.strip()}
    parsed = {recognize(v) for v in values}
    leading = any(v.fmt == "000123" for v in parsed)
    kinds = {v.kind for v in parsed}
    if "decimal" in kinds:
        kinds.discard("integer")
    if len(kinds) > 1 or "invalid" in kinds:
        return "mixed", leading
    return next(iter(kinds), "unknown"), leading


def infer(name, kind, is_id, role):
    tokens = set(words(name))
    if is_id or identifier(name) or role == "id":
        return "identifier"
    if kind in {"date", "datetime", "boolean"}:
        return kind
    if tokens & {"city", "region", "country", "страна", "город", "регион"}:
        return "geography"
    if kind == "percent" or tokens & {"percent", "pct", "процент", "доля"}:
        return "percentage"
    if kind == "money" or tokens & {
        "amount",
        "revenue",
        "sales",
        "price",
        "cost",
        "сумма",
        "цена",
        "выручка",
        "стоимость",
    }:
        return "monetary_amount"
    if tokens & {"qty", "quantity", "count", "units", "количество", "колво"}:
        return "quantity"
    if role == "category" or tokens & {"group", "channel", "type", "категория", "тип", "канал"}:
        return "category"
    if kind in {"integer", "decimal"}:
        return "numeric"
    return "text" if kind == "text" else "unknown"


def suggested_role(semantic):
    if semantic in {"numeric", "monetary_amount", "quantity", "percentage"}:
        return "measure"
    if semantic in {"category", "boolean", "geography"}:
        return "dimension"
    if semantic in {"date", "datetime"}:
        return "time"
    return semantic


class Dictionary:
    def __init__(self, catalog):
        self.catalog = catalog
        with catalog.connection() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS dictionary_entries (
                dataset TEXT NOT NULL REFERENCES datasets(id), field TEXT NOT NULL,
                revision INTEGER NOT NULL, updated TEXT NOT NULL, card TEXT NOT NULL,
                PRIMARY KEY (dataset,field))""")

    def get(self, data, audit=None, *, sample=None):
        # Preparation preserves each field 1:1. Refresh aligns incoming fields
        # by unique headers before publishing them in the same physical order.
        # Fail closed if a future transformation changes that contract.
        original = self.catalog.dataset(data["projectId"], data["id"], 1)
        if len(data["columns"]) != len(original["columns"]) or data["operation"] not in {
            "import",
            "prepare",
            "refresh",
        }:
            raise Problem("invalid")
        with self.catalog.connection() as db:
            saved = {
                r["field"]: r
                for r in db.execute(
                    "SELECT * FROM dictionary_entries WHERE dataset=?", (data["id"],)
                )
            }
        rows = [] if audit else sample
        if rows is None:
            rows = read_page(self.catalog.snapshot(data), 0, SAMPLE)
        fields = []
        for i, name in enumerate(data["columns"]):
            key = f"c{i}"
            entry = saved.get(key)
            if audit:
                profile = audit["profiles"][i]
                kind, role, leading = profile["type"], profile["role"], False
            else:
                kind, leading = sampled(r[i] for r in rows)
                role = None
            if kind not in TYPES:
                kind = "unknown"
            guess = infer(name, kind, leading or identifier(original["columns"][i]), role)
            card = Annotation.model_validate_json(entry["card"]) if entry else Annotation()
            sensitive = i in data["sensitiveColumns"]
            if sensitive:
                # A formerly non-sensitive header may now look like a credential.
                card.share = False
            fields.append(
                {
                    "columnId": key,
                    "alias": alias(i),
                    "name": name,
                    "original": original["columns"][i],
                    "type": kind,
                    "suggestion": guess,
                    "suggestedRole": suggested_role(guess),
                    "sensitive": sensitive,
                    "revision": entry["revision"] if entry else 0,
                    "card": card.model_dump(),
                }
            )
        return {
            "fields": fields,
            "sample": data["rows"] if audit else len(rows),
            "audited": bool(audit),
            "epoch": data["epoch"],
        }

    def save(self, data, body):
        i = int(body.columnId[1:])
        if i >= len(data["columns"]) or (body.card.share and i in data["sensitiveColumns"]):
            raise Problem("invalid")
        with self.catalog.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            require_current(db, data, body.epoch)
            current = db.execute(
                "SELECT revision FROM dictionary_entries WHERE dataset=? AND field=?",
                (data["id"], body.columnId),
            ).fetchone()
            if (current[0] if current else 0) != body.revision:
                raise Problem("dictionary_changed", 409)
            db.execute(
                """INSERT INTO dictionary_entries(dataset,field,revision,updated,card)
                   VALUES (?,?,?,?,?) ON CONFLICT(dataset,field) DO UPDATE SET
                   revision=excluded.revision,updated=excluded.updated,card=excluded.card""",
                (
                    data["id"],
                    body.columnId,
                    body.revision + 1,
                    timestamp(),
                    body.card.model_dump_json(),
                ),
            )
        return {"columnId": body.columnId, "revision": body.revision + 1}
