"""A saved metric is a small data structure, never user-supplied SQL."""

import re
from decimal import Decimal
from typing import Literal

from pydantic import Field, ValidationError

from server.core.contracts import Column, Strict
from server.core.errors import Problem
from server.core.sql_values import NUMBER_PATTERN, NUMBER_TYPE, as_number

NUMERIC = {"gt": ">", "gte": ">=", "lt": "<", "lte": "<="}
TEXT = {"eq": "=", "ne": "<>"}


class Condition(Strict):
    columnId: Column
    op: Literal["eq", "ne", "gt", "gte", "lt", "lte"]
    value: str = Field(max_length=256)

    def parameter(self) -> str:
        if self.op in TEXT:
            if "\x00" in self.value:
                raise Problem("invalid")
            return self.value
        token = self.value.strip()
        if not re.fullmatch(NUMBER_PATTERN, token):
            raise Problem("invalid")
        number = "".join(token.split()).replace(",", ".")
        if Decimal(number).copy_abs() >= 10**18:
            raise Problem("invalid")
        return number

    def predicate(self) -> str:
        if self.op in TEXT:
            return f"{self.columnId} {TEXT[self.op]} ?"
        return f"{as_number(self.columnId)} {NUMERIC[self.op]} ?::{NUMBER_TYPE}"


class MetricSpec(Strict):
    kind: Literal["count", "distinct", "sum", "avg", "share", "ratio"]
    columnId: Column | None = None
    subtract: list[Column] = Field(default_factory=list, max_length=4)
    denominatorId: Column | None = None
    match: str | None = Field(default=None, min_length=1, max_length=256)
    groupBy: Column | None = None
    filters: list[Condition] = Field(default_factory=list, max_length=4)

    def fields(self) -> set[str]:
        fields = {self.columnId, self.denominatorId, self.groupBy, *self.subtract}
        fields.update(f.columnId for f in self.filters)
        return fields - {None}


def validate(data: dict, spec: MetricSpec | dict) -> MetricSpec:
    """Recheck a stored definition, including IDs, against the requested snapshot."""
    try:
        raw = spec.model_dump() if isinstance(spec, MetricSpec) else spec
        rule = MetricSpec.model_validate(raw)
    except ValidationError:
        raise Problem("invalid") from None
    available = {f"c{i}" for i in range(len(data["columns"]))}
    if (
        not rule.fields() <= available
        or (rule.columnId is None) != (rule.kind == "count")
        or (rule.denominatorId is not None) != (rule.kind == "ratio")
        or (rule.kind == "ratio" and rule.columnId == rule.denominatorId)
        or (rule.match is not None) != (rule.kind == "share")
        or (rule.match is not None and (not rule.match.strip() or "\x00" in rule.match))
        or (rule.subtract and rule.kind not in {"sum", "avg"})
        or rule.columnId in rule.subtract
        or len(set(rule.subtract)) != len(rule.subtract)
    ):
        raise Problem("invalid")
    for condition in rule.filters:
        condition.parameter()
    return rule
