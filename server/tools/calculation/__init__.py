"""Apply a version-independent metric to one or two local snapshots."""

from decimal import localcontext
from pathlib import Path

import duckdb

from server.core.database import database
from server.core.errors import Problem

from .aggregate import summarize
from .model import MetricSpec, validate
from .report import Snapshot, report
from .scenarios import check
from .source import evidence, group_limit, prepare

__all__ = ["MetricSpec", "calculate", "validate"]


def _inspect(catalog, data: dict, rule: MetricSpec, scenarios: bool) -> tuple[Snapshot, list]:
    with database(Path(":memory:"), catalog.snapshot(data)) as db:
        prepare(db, rule)
        count, limited = group_limit(db, rule)
        grouped = rule.groupBy is not None and not limited
        result = summarize(db, rule, grouped)
        winner, tie = result.winner
        missing, blanks = evidence(db, "missing")
        invalid, errors = evidence(db, "x IS NULL AND NOT missing")
        point = {
            "versionId": data["versionId"],
            "rows": result.total.rows,
            "used": result.total.used,
            "missing": missing,
            "missingExamples": blanks,
            "invalid": invalid,
            "invalidExamples": errors,
            "value": result.total.value,
            "numerator": result.total.numerator,
            "denominator": result.total.denominator,
            "leader": winner,
            "tie": tie,
        }
        tests = check(db, rule, grouped, result, len(data["columns"])) if scenarios else []
        return Snapshot(point, result.groups, count, limited), tests


def calculate(
    catalog,
    data: dict,
    spec: MetricSpec | dict,
    previous: dict | None = None,
    *,
    scenarios: bool = True,
) -> dict:
    rule = validate(data, spec)
    if previous:
        if previous.get("id") != data.get("id"):
            raise Problem("invalid")
        validate(previous, rule)
    try:
        with localcontext() as context:
            # 38-digit fixed-point sums may be divided before two ratios are compared.
            context.prec = 84
            old = _inspect(catalog, previous, rule, False)[0] if previous else None
            now, tests = _inspect(catalog, data, rule, scenarios)
            return report(now, old, tests, rule.kind)
    except duckdb.Error as exc:
        raise Problem("storage", 503) from exc
