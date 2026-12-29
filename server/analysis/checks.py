"""Bounded checks on one local table version. Category labels stay local."""

from pathlib import Path

import duckdb

from server.analysis.distributions import LABEL_LENGTH
from server.core.database import database
from server.core.errors import Problem
from server.core.sql_values import clean_text

_WIDTHS = {"duplicates": (0,), "coverage": (1,), "uniqueness": (1, 2, 3), "missing_by": (2,)}
_MAX_GROUPS = 50


def validate_checks(data, checks):
    if not isinstance(checks, list) or len(checks) > 4:
        raise Problem("invalid")
    allowed = {f"c{i}" for i in range(len(data["columns"]))}
    seen = set()
    for check in checks:
        if not isinstance(check, dict) or set(check) != {"kind", "columns"}:
            raise Problem("invalid")
        kind, columns = check["kind"], check["columns"]
        if (
            not isinstance(kind, str)
            or not isinstance(columns, list)
            or len(columns) not in _WIDTHS.get(kind, ())
            or any(not isinstance(col, str) or col not in allowed for col in columns)
            or len(set(columns)) != len(columns)
        ):
            raise Problem("invalid")
        # Swapping target and group changes the denominator for missing_by.
        signature = (kind, tuple(columns) if kind == "missing_by" else frozenset(columns))
        if signature in seen:
            raise Problem("invalid")
        seen.add(signature)
    return checks


def _missing_by(db, check, rows):
    target, group = check["columns"]
    # Keep nonblank labels exact and group on the full key, never its displayed
    # prefix. Totals include even the categories beyond the local display limit.
    results = db.execute(f"""
        WITH categories AS (
            SELECT CASE WHEN {clean_text(group)} <> '' THEN {group} END AS label,
                   count(*) AS n,
                   count(*) - count(*) FILTER (WHERE {clean_text(target)} <> '') AS missing
            FROM src GROUP BY 1
        )
        SELECT left(label, {LABEL_LENGTH}), length(label) > {LABEL_LENGTH},
               n, missing, count(*) OVER (), sum(missing) OVER ()
        FROM categories
        ORDER BY missing / n DESC, n DESC, label ASC NULLS LAST
        LIMIT {_MAX_GROUPS}
    """).fetchall()
    group_count, matched = results[0][-2:] if results else (0, 0)
    return {
        **check,
        "total": rows,
        "matched": matched,
        "distinct": None,
        "groupCount": group_count,
        "truncated": group_count > len(results),
        "groups": [
            {
                "label": label,
                "truncated": bool(long),
                "total": n,
                "missing": missing,
                "pct": 100 * missing / n,
            }
            for label, long, n, missing, _, _ in results
        ],
    }


def _measure(db, check, rows):
    kind, columns = check["kind"], check["columns"]
    if kind == "missing_by":
        return _missing_by(db, check, rows)
    if kind == "duplicates":
        # rid is the reader's row number. Compare all stored values exactly,
        # including blanks, case and whitespace. No hash-only equality.
        distinct = db.execute(
            "SELECT count(*) FROM (SELECT DISTINCT * EXCLUDE(rid) FROM src)"
        ).fetchone()[0]
        matched = rows - distinct
    else:
        # Use the same blank test as grain inspection, keeping raw text for
        # equality. Only complete tuples participate in a uniqueness check.
        filled = " AND ".join(f"{clean_text(col)} <> ''" for col in columns)
        if kind == "coverage":
            matched = rows - db.execute(f"SELECT count(*) FROM src WHERE {filled}").fetchone()[0]
            distinct = None
        else:
            matched, distinct = db.execute(
                f"SELECT count(*), count(DISTINCT ({', '.join(columns)})) FROM src WHERE {filled}"
            ).fetchone()
    return {**check, "total": rows, "matched": matched, "distinct": distinct}


def run_checks(catalog, data, checks, job=None):
    validate_checks(data, checks)
    if not checks:
        return []
    path = catalog.snapshot(data)
    results = []
    try:
        with job.database(path) if job is not None else database(Path(":memory:"), path) as db:
            # Keep only one potentially large DISTINCT table alive at a time.
            for check in checks:
                if job is not None:
                    job.check()
                results.append(_measure(db, check, data["rows"]))
            if job is not None:
                job.check()
    except duckdb.Error as exc:
        if job is not None:
            job.check()
        raise Problem("storage", 503) from exc
    return results
