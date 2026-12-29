"""Read-only DuckDB plans over one immutable DAIL snapshot."""

import re
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Literal

import duckdb
from pydantic import Field, ValidationError

from .audit_engine import database
from .distributions import LABEL_LENGTH
from .import_csv import PAGE_SIZE, Problem
from .transforms import Column, Strict


class Filter(Strict):
    column: Column
    op: Literal[
        "eq", "ne", "gt", "gte", "lt", "lte", "contains", "empty", "filled", "before", "after"
    ]
    value: str = Field(default="", max_length=4096)


class Query(Strict):
    metric: Literal["count", "distinct", "sum", "avg", "min", "max", "median", "rows"] = "count"
    measure: Column | None = None
    group: Column | None = None
    period: Literal["none", "day", "month", "quarter", "year"] = "none"
    sort: Literal["desc", "asc", "key"] | None = None
    limit: int = Field(default=10, ge=1, le=100)
    filters: list[Filter] = Field(default_factory=list, max_length=4)


# Fixed grammar, shared by the Python parameter validator and DuckDB's RE2.
# Up to 10^6 values of DECIMAL(30,12) fit in a DECIMAL(38,12) sum.
_NUMBER = r"[+-]?(?:(?:[0-9]+|[0-9]{1,3}(?:[   ][0-9]{3})+)(?:[.,][0-9]{1,12})?|[.,][0-9]{1,12})"
_TYPE = "DECIMAL(30,12)"
_DATE_TEXT = (
    r"(?:[0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}\.[0-9]{1,2}\.[0-9]{4})"
    r"(?:[ T][0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\.[0-9]{1,6})?)?)?"
)
_NUMERIC = {"gt": ">", "gte": ">=", "lt": "<", "lte": "<="}
_DATE = {"before": "<", "after": ">"}
# Python str.isspace(): Unicode separators, line/record breaks and NEL.
# DuckDB's trim with a long Unicode character list is costly on wide CSVs.
_SPACE = r"\x09-\x0d\x1c-\x1f\x{85}\p{Z}"
_PERIOD = {
    "day": "strftime(stamp, '%Y-%m-%d')",
    "month": "strftime(stamp, '%Y-%m')",
    "quarter": "strftime(stamp, '%Y-Q') || quarter(stamp)::VARCHAR",
    "year": "strftime(stamp, '%Y')",
}
_METRIC = {
    "count": "count(*)",
    "rows": "count(*)",
    "distinct": "count(DISTINCT x)",
    "sum": "sum(x)",
    "avg": "avg(x)",
    "min": "min(x)",
    "max": "max(x)",
    # Average the two central values in fixed point: median() interpolates
    # via double and loses precision for opposite signs and large magnitudes.
    "median": "(quantile_disc(x, 0.5 ORDER BY x ASC) + quantile_disc(x, 0.5 ORDER BY x DESC)) * 0.5",
}
_SORT = {
    "desc": "amount DESC NULLS LAST, label ASC",
    "asc": "amount ASC NULLS LAST, label ASC",
    "key": "label ASC",
}


def _parameter(f):
    if f.op in _NUMERIC:
        s = f.value.strip()
        if not re.fullmatch(_NUMBER, s):
            raise Problem("invalid")
        token = "".join(s.split()).replace(",", ".")
        if Decimal(token).copy_abs() >= 10**18:
            raise Problem("invalid")
        return token
    if f.op in _DATE:
        s = f.value.strip()
        if re.fullmatch(r"[0-9]{1,2}\.[0-9]{1,2}\.[0-9]{4}", s):
            d, m, y = map(int, s.split("."))
        elif re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", s):
            y, m, d = map(int, s.split("-"))
        else:
            raise Problem("invalid")
        return date(y, m, d).isoformat()
    if (f.op == "contains" and not f.value.strip()) or "\x00" in f.value:
        raise Problem("invalid")
    return f.value


def _plan(data, spec):
    try:
        q = Query.model_validate(spec.model_dump() if isinstance(spec, Query) else spec)
        ids = {f"c{i}" for i in range(len(data["columns"]))}
        fields = {q.measure, q.group, *(f.column for f in q.filters)} - {None}
        if (
            not fields <= ids
            or ((q.measure is None) != (q.metric in {"count", "rows"}))
            or (q.metric == "rows" and q.group)
            or (q.period != "none" and not q.group)
        ):
            raise Problem("invalid")
        if q.sort is None:
            q.sort = "key" if q.period != "none" else "desc"
        for f in q.filters:
            if f.op in {"empty", "filled"}:
                f.value = ""
            else:
                f.value = _parameter(f)
        return q
    except (ValidationError, ValueError):
        raise Problem("invalid") from None


def validate(data, spec):
    return _plan(data, spec).model_dump()


def _clean(col):
    return f"regexp_replace({col}, '^[{_SPACE}]+|[{_SPACE}]+$', '', 'g')"


def _filled(col):
    return f"regexp_matches({col}, '[^{_SPACE}]')"


def _number(col):
    cleaned = _clean(col)
    return (
        f"CASE WHEN regexp_full_match({cleaned}, '{_NUMBER}') "
        f"THEN try_cast(translate({cleaned}, ',   ', '.') AS {_TYPE}) END"
    )


def _stamp(col):
    # Accept dates and local date-times; do not silently infer a timezone or
    # a locale for ambiguous slash dates. Reject non-calendar dates and year 0.
    cleaned = _clean(col)
    return (
        f"CASE WHEN regexp_full_match({cleaned}, '{_DATE_TEXT}') "
        f"AND NOT regexp_matches({cleaned}, '^(0000-|[0-9]{{1,2}}[.][0-9]{{1,2}}[.]0000)') THEN "
        f"try_strptime(replace({cleaned}, 'T', ' '), ['%Y-%m-%d', '%d.%m.%Y', '%Y-%m-%d %H:%M', "
        "'%d.%m.%Y %H:%M', '%Y-%m-%d %H:%M:%S', '%d.%m.%Y %H:%M:%S', "
        "'%Y-%m-%d %H:%M:%S.%f', '%d.%m.%Y %H:%M:%S.%f']) END"
    )


def _date(col):
    return f"({_stamp(col)})::DATE"


def _where(filters):
    conditions, params = [], []
    for f in filters:
        col = f.column
        if f.op in {"empty", "filled"}:
            conditions.append(("NOT " if f.op == "empty" else "") + _filled(col))
            continue
        if f.op in _NUMERIC:
            expr = f"{_number(col)} {_NUMERIC[f.op]} ?::{_TYPE}"
        elif f.op in _DATE:
            expr = f"{_date(col)} {_DATE[f.op]} ?::DATE"
        elif f.op == "contains":
            expr = f"contains(lower({col}), lower(?))"
        else:
            expr = f"{col} {'=' if f.op == 'eq' else '<>'} ?"
        conditions.append(expr)
        params.append(f.value)
    return " AND ".join(conditions) or "true", params


def _source(q):
    """The only identifiers are generated cN names checked against this snapshot."""
    where, params = _where(q.filters)
    if q.measure:
        blank = f"NOT {_filled(q.measure)}"
        x = (
            f"CASE WHEN NOT ({blank}) THEN {q.measure} END"
            if q.metric == "distinct"
            else _number(q.measure)
        )
    else:
        blank, x = "false", "1"
    if q.period != "none":
        blank_date = f"NOT {_filled(q.group)}"
        stamp = _date(q.group)
        label = _PERIOD[q.period]
    else:
        blank_date, stamp = "false", "NULL::DATE"
        label = (
            f"CASE WHEN {_filled('raw_key')} THEN raw_key END" if q.group else "NULL::VARCHAR"
        )
    sql = f"""WITH parsed AS (
    SELECT rid, {x} AS x, {blank} AS blank, {blank_date} AS blank_date,
           {stamp} AS stamp, {q.group or "NULL::VARCHAR"} AS raw_key
    FROM src WHERE {where}
), filtered AS (
    SELECT rid, x, blank, blank_date, {label} AS label FROM parsed
)"""
    return sql, params


def _stats(q):
    sql, params = _source(q)
    # A null group (missing key or unparseable date) is not the grand total.
    key = "grouping(label) AS grand, label" if q.group else "1 AS grand, NULL::VARCHAR AS label"
    grouping = "GROUP BY GROUPING SETS ((label), ())" if q.group else ""
    distinct = "count(DISTINCT x)" if q.measure else "0"
    bad_date = "count(*) FILTER (WHERE label IS NULL)" if q.period != "none" else "0"
    sql += f""", stats AS (
    SELECT {key}, count(*) AS n, count(x) AS valid,
           count(*) FILTER (WHERE blank) AS missing,
           {bad_date} AS invalid_dates, count(*) FILTER (WHERE blank_date) AS missing_dates,
           {distinct} AS different, {_METRIC[q.metric]} AS amount
    FROM filtered {grouping}
)"""
    return sql, params


def _order(q):
    return "label IS NULL, " + _SORT[q.sort]


def _results(q):
    sql, params = _stats(q)
    sql += f"""
SELECT grand, left(label, {LABEL_LENGTH}), length(label) > {LABEL_LENGTH},
       n, valid, missing, invalid_dates, missing_dates, different, amount,
       count(*) OVER () - 1 AS groups_total
FROM stats ORDER BY grand DESC, {_order(q)} LIMIT {q.limit + 1}"""
    return sql, params


def execute(catalog, data, spec, job=None):
    q = _plan(data, spec)
    sql, params = _results(q)
    try:
        path = catalog.snapshot(data)
        with job.database(path) if job is not None else database(Path(":memory:"), path) as db:
            rows = db.execute(sql, params).fetchall()
    except duckdb.Error as exc:
        if job is not None:
            job.check()
        raise Problem("storage", 503) from exc
    groups = []
    warning = False
    for (
        grand,
        label,
        long,
        n,
        valid,
        missing,
        invalid_dates,
        missing_dates,
        distinct,
        amount,
        count,
    ) in rows:
        if amount is not None:
            if isinstance(amount, Decimal):
                if amount == amount.to_integral_value():
                    amount = int(amount)
                else:
                    warning |= Decimal(str(float(amount))) != amount
                    amount = float(amount)
            warning |= abs(amount) >= 2**53
        if grand:
            result = {
                "total": data["rows"],
                "matched": n,
                "valid": valid,
                "missing": missing,
                "invalid": n - valid - missing,
                "invalidDates": invalid_dates,
                "missingDates": missing_dates,
                "value": amount,
                "distinct": distinct,
                "groupCount": count,
                "groups": groups,
                "sql": sql,
                "params": params,
            }
        else:
            groups.append(
                {
                    "label": label,
                    "truncated": bool(long),
                    "value": amount,
                    "count": n,
                    "valid": valid,
                    "distinct": distinct,
                }
            )
    result["precisionWarning"] = warning
    return result


def records(catalog, data, spec, bucket, page):
    q = _plan(data, spec)
    if type(page) is not int or not 1 <= page <= 1_000_000:
        raise Problem("invalid")
    if bucket is None:
        sql, params = _source(q)
        hits = "SELECT rid FROM filtered"
    else:
        if not q.group or type(bucket) is not int or not 0 <= bucket < q.limit:
            raise Problem("invalid")
        sql, params = _stats(q)
        sql += f""", selected AS (
    SELECT label FROM stats WHERE grand=0 ORDER BY {_order(q)} LIMIT 1 OFFSET ?
)"""
        params.append(bucket)
        hits = "SELECT rid FROM filtered f JOIN selected s ON f.label IS NOT DISTINCT FROM s.label"
    sql += f""", hits AS ({hits}), page_ids AS (
    SELECT rid FROM hits ORDER BY rid LIMIT {PAGE_SIZE} OFFSET ?
)
SELECT totals.n, p.* FROM (SELECT count(*) AS n FROM hits) totals
LEFT JOIN (SELECT src.* FROM src JOIN page_ids USING (rid)) p ON true ORDER BY p.rid"""
    params.append((page - 1) * PAGE_SIZE)
    try:
        with database(Path(":memory:"), catalog.snapshot(data)) as db:
            rows = db.execute(sql, params).fetchall()
    except duckdb.Error as exc:
        raise Problem("storage", 503) from exc
    total = rows[0][0]
    if bucket is not None and not total:
        raise Problem("invalid")
    return {
        "total": total,
        "rows": [{"id": rid, "cells": list(cells)} for _, rid, *cells in rows if rid is not None],
    }
