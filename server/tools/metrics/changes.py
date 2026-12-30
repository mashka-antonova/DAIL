"""Measure completeness on comparable physical fields, even across full uploads."""

import duckdb

from server.core.errors import Problem
from server.core.sql_values import is_filled


def _blanks(db, catalog, data):
    db.read_parquet(str(catalog.snapshot(data))).create_view("snapshot", replace=True)
    expressions = [
        f"count(*) FILTER (WHERE NOT {is_filled(f'c{i}')} OR c{i} IS NULL)"
        for i in range(len(data["columns"]))
    ]
    return db.execute(f"SELECT {','.join(expressions)} FROM snapshot").fetchall()[0]


def completeness(catalog, data, previous):
    if len(previous["columns"]) != len(data["columns"]):
        raise Problem("version_changed", 409)
    try:
        with duckdb.connect(config={"threads": 2, "memory_limit": "384MB"}) as db:
            before = _blanks(db, catalog, previous)
            after = _blanks(db, catalog, data)
    except duckdb.Error as exc:
        raise Problem("storage", 503) from exc
    changes = []
    for i, (a, b) in enumerate(zip(before, after, strict=True)):
        old = 100 * a / previous["rows"] if previous["rows"] else None
        new = 100 * b / data["rows"] if data["rows"] else None
        delta = new - old if old is not None and new is not None else None
        if a != b or delta:
            changes.append({"index": i, "before": a, "after": b, "delta": delta})
    return sorted(changes, key=lambda change: -abs(change["delta"] or 0))
