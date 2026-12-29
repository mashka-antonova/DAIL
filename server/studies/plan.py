"""A small, closed operation vocabulary shared by local and suggested plans."""

import re
from typing import Annotated, Literal

from pydantic import Field, ValidationError

from server.core.contracts import Column
from server.core.errors import Problem
from server.core.identifiers import new_id
from server.quality.plan import Model

Question = Annotated[str, Field(max_length=4000)]
Mode = Literal["quick", "research"]


class Operation(Model):
    kind: Literal["schema", "audit", "counts", "preview"]
    columnId: Column | None = None
    trim: bool = False
    deduplicate: bool = False


class Edit(Operation):
    id: str | None = Field(None, pattern=r"^[a-f0-9]{32}$")


class Start(Model):
    question: Question = ""
    mode: Mode = "research"
    columnId: Column | None = None
    plan: list[Edit] | None = Field(None, min_length=1, max_length=20)
    epoch: int | None = Field(None, ge=0)


class View(Model):
    mode: Mode


class Revision(Model):
    question: Question | None = None
    revision: int = Field(ge=1)
    plan: list[Edit] = Field(min_length=1, max_length=20)
    epoch: int | None = Field(None, ge=0)


class Execute(Model):
    epoch: int | None = Field(None, ge=0)
    revision: int | None = Field(None, ge=1)


def parameters(step):
    return {k: step[k] for k in Operation.model_fields}


def _position(data, column):
    if column is not None and int(column[1:]) >= len(data["columns"]):
        raise Problem("invalid")


def validate(data, plan, *, complete=False):
    """No expressions or supplied dependencies. Prerequisites always point backwards."""
    if not isinstance(plan, list) or not 1 <= len(plan) <= 20:
        raise Problem("invalid")
    try:
        steps = [Operation.model_validate(item) for item in plan]
    except ValidationError as exc:
        raise Problem("invalid") from exc
    schema = Operation(kind="schema")
    if steps[0] != schema:
        if complete and schema not in steps:
            steps.insert(0, schema)
        else:
            raise Problem("invalid")
    result = []
    for step in steps:
        _position(data, step.columnId)
        if (step.kind in ("counts", "preview")) != (step.columnId is not None):
            raise Problem("invalid")
        if step.kind == "preview":
            step.trim = True
        if step.kind in ("schema", "audit") and step.trim:
            raise Problem("invalid")
        if step.deduplicate:
            if step.kind != "counts":
                raise Problem("invalid")
            base = step.model_copy(update={"deduplicate": False})
            if base not in result:
                if complete and base not in steps:
                    result.append(base)
                else:
                    raise Problem("invalid")
        if step in result:
            raise Problem("invalid")
        result.append(step)
    if len(result) > 20:
        raise Problem("invalid")
    return [step.model_dump() for step in result]


def arrange(data, edits, previous=()):
    """Preserve step identities across reordering. Never let a client supply run IDs."""
    operations = validate(data, [e.model_dump(exclude={"id"}) for e in edits])
    old = {step["id"]: step for step in previous}
    reserved = [e.id for e in edits if e.id]
    if len(set(reserved)) != len(reserved) or not set(reserved) <= old.keys():
        raise Problem("invalid")
    ordered = []
    for edit, op in zip(edits, operations, strict=True):
        identity = edit.id or next(
            (key for key, step in old.items() if key not in reserved and parameters(step) == op),
            None,
        )
        depends = [ordered[0]["id"]] if ordered else []
        if op["deduplicate"]:
            base = {**op, "deduplicate": False}
            depends.append(next(s["id"] for s in ordered if parameters(s) == base))
        old_step = old.pop(identity, None)
        step = {**op, "id": identity or new_id(), "dependsOn": depends, "runId": None}
        if old_step:
            if parameters(old_step) == op and old_step["dependsOn"] == depends:
                step["runId"] = old_step.get("runId")
            elif old_step.get("runId"):
                step["stale"] = True
        ordered.append(step)
    return ordered


def infer(data, question, column):
    """Local routing only. An unknown metric is a clarification, never a made-up answer."""
    _position(data, column)
    q = question.strip().casefold()
    names = [name.strip().casefold() for name in data["columns"]]
    if not column:
        named = [
            f"c{i}"
            for i, n in enumerate(names)
            if n and len(n) <= len(q) and re.search(r"(?<!\w)" + re.escape(n) + r"(?!\w)", q)
        ]
        if len(named) == 1:
            column = named[0]
        elif not named and re.search(r"канал|на кассе|checkout|channel", q):
            fields = [f"c{i}" for i, n in enumerate(names) if n in ("канал", "channel")]
            if len(fields) == 1:
                column = fields[0]
    plan = [Edit(kind="schema")]
    separate = re.search(
        r"без (?:повтор|дубл)|исключ.*(?:повтор|дубл)|without duplicates|deduplicat", q
    )
    frequency = re.search(
        r"чаще|частот|категори|по групп|реже|распредел|встреча|сравни|сгруппи|"
        r"(?:сколько|количество|число) (?:строк|записей|погашений) (?:по|для|в кажд)|"
        r"больше (?:строк|записей)|по каналам|compare|categor|frequen|group|common|"
        r"distribution|counts? (?:by|per)|(?:rows|records) (?:by|per)|more often",
        q,
    )
    size = re.search(
        r"структур|размер|полей|столбц|какие поля|сколько (?:всего )?(?:строк|записей)|"
        r"число (?:строк|записей)|schema|column|fields?|how many (?:rows|records)|table size",
        q,
    )
    quality = re.search(
        r"качеств|аудит|пропуск|аномал|нарушен|совпад|пуст|заполн|ошиб|выброс|"
        r"quality|audit|missing|anomal|invalid|empty|complete|outlier",
        q,
    )
    if not (frequency and separate):
        quality = quality or re.search(r"дубл|повтор|duplicate|repeat", q)
    if not (size or frequency or re.search(r"пробел|trim|whitespace", q)):
        quality = quality or re.search(r"провер|check", q)
    if re.search(
        r"успеш|эффективн|лучши|лучшая|лучше|best|successful|effective", q
    ) and not re.search(r"числу записей|количеству строк|row count|record count", q):
        return [], "metric"
    if re.search(
        r"\b(?:средн|сумм|прогноз|корреляц|медиан|доход|average|sum\b|predict|correlat|median|forecast)",
        q,
    ):
        return [], "unsupported"
    if not q or quality:
        plan.append(Edit(kind="audit"))
    if frequency:
        if not column:
            return [], "column"
        # The accepted coupon question compares labels after trimming. Other tasks
        # count the exact labels unless normalization was expressly requested.
        trim = bool(re.search(r"без пробел|убра[тв].*пробел|обрез.*пробел|trim|ignore.*space", q))
        coupon = (
            re.search(r"погаша.*купон|coupons? redeemed", q)
            and re.search(r"касс|checkout", q)
            and re.search(r"онлайн|online", q)
        )
        if coupon and not re.search(r"с пробел|с уч[её]том пробел|как есть|raw|exact labels", q):
            trim = True
        plan.append(Edit(kind="counts", columnId=column, trim=trim))
        if separate:
            plan.append(Edit(kind="counts", columnId=column, trim=trim, deduplicate=True))
    elif re.search(r"пробел|trim|whitespace", q):
        if not column:
            return [], "column"
        plan.append(Edit(kind="preview", columnId=column, trim=True))
    elif not quality and q and not size:
        return [], "unsupported"
    return plan, None
