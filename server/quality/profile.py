"""Exact full-table profiles. Only batches of distinct values enter Python.

src contains immutable strings. Per-column dictionaries p0, p1, ... retain both
the exact strings and the evidence for each finding. Frequency weights preserve
all repetitions in the summary, the quantiles and the chart bins.
"""

from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, time
from functools import partial
from itertools import pairwise

from duckdb import DuckDBPyConnection

from server.quality.formats import headers, identifier
from server.quality.profile_checks import apply_checks
from server.quality.profile_values import classify


@dataclass(frozen=True)
class _Inference:
    """Only summary is exposed in the report. The other fields guide later checks."""

    summary: dict
    best: str
    mixed_units: bool
    mixed_zones: bool


def _infer(db: DuckDBPyConnection, name: str, role: str) -> _Inference:
    kinds = dict(
        db.execute("""SELECT kind,sum(n) FROM _classified
                             WHERE NOT missing GROUP BY kind""").fetchall()
    )
    invalid = kinds.pop("invalid", 0)
    if "decimal" in kinds:
        kinds["decimal"] += kinds.pop("integer", 0)
    best = max(sorted(kinds), key=lambda k: (kinds[k], k != "text"), default="unknown")
    matched = kinds.get(best, 0)
    mixed = len(kinds) > 1 or invalid > 0
    inferred = "mixed" if mixed else best
    # Compute lengths and the evidence for type inference in a single pass.
    leading, distinct, filled, single, lo, hi, avg, units, timezone_types = db.execute("""
            SELECT bool_or(fmt='000123'), count(*), coalesce(sum(n),0),
                   coalesce(countif(n=1),0), min(length(v)), max(length(v)),
                   sum(length(v)*n)/sum(n),
            count(distinct CASE WHEN kind='money' THEN regexp_extract(fmt, '[€$₽£]')
                                WHEN kind IN ('integer','decimal') THEN 'number'
                                WHEN kind='percent' THEN 'percent' END),
            count(distinct fmt='ISO 8601 TZ') FILTER (WHERE iso IS NOT NULL AND kind IN ('time','datetime'))
            FROM _classified WHERE NOT missing""").fetchone()
    if role == "auto":
        if identifier(name) or leading:
            role = "id"
        elif matched and matched >= filled / 2 and best in {"date", "time", "datetime"}:
            role = "date"
        elif (
            matched and matched >= filled / 2 and best in {"integer", "decimal", "money", "percent"}
        ):
            role = "number"
        elif filled and (distinct <= 50 or distinct * 2 <= filled):
            role = "category"
        else:
            role = "text"
    summary = {
        "type": inferred,
        "role": role,
        "filled": filled,
        "distinct": distinct,
        "singletons": single,
        "minLength": lo,
        "maxLength": hi,
        "meanLength": avg,
        "matched": matched,
    }
    return _Inference(summary, best, mixed_units=units > 1, mixed_zones=timezone_types > 1)


def _temporal(db: DuckDBPyConnection, best: str) -> dict | None:
    if best not in {"date", "time", "datetime"}:
        return None
    low, high = db.execute(
        "SELECT min(iso), max(iso) FROM _classified WHERE kind=?", [best]
    ).fetchone()
    if low is None:
        return None
    if best == "time":
        low_time, high_time = time.fromisoformat(low), time.fromisoformat(high)

        def seconds(t):
            return t.hour * 3600 + t.minute * 60 + t.second + t.microsecond / 1000000

        delta = seconds(high_time) - seconds(low_time)
    else:
        start = datetime.fromisoformat(low)
        end = datetime.fromisoformat(high)
        delta = (end.replace(tzinfo=None) - start.replace(tzinfo=None)).total_seconds()
    return {"min": low, "max": high, "span": f"{delta:.6f}".rstrip("0").rstrip(".") + " s"}


def _numeric(db: DuckDBPyConnection, index: int, factor: float) -> dict | None:
    # Re-expand weights inside DuckDB, not in the browser or a Python list.
    summary = db.execute(f"""
        SELECT count(*), min(num), max(num), avg(num), var_pop(num),
               quantile_cont(num,[0.01,0.05,0.25,0.50,0.75,0.95,0.99]),
               countif(num=0), countif(num<0)
        FROM src JOIN _classified ON c{index}=v WHERE num IS NOT NULL
    """).fetchone()
    n, lo, hi, mean, var, quantiles, zero, neg = summary
    if not n:
        return None
    p1, p5, q1, median, q3, p95, p99 = quantiles
    iqr = q3 - q1
    lower = upper = None
    if n >= 4 and iqr > 0:
        lower = q1 - factor * iqr
        upper = q3 + factor * iqr
    result = db.execute("""SELECT num FROM _classified WHERE num IS NOT NULL
                         GROUP BY num HAVING sum(n)>1 ORDER BY sum(n) DESC, num LIMIT 1""").fetchone()
    endpoints = (
        [lo, hi] if lo == hi else [lo] + [lo + (hi - lo) * (j / 10) for j in range(1, 10)] + [hi]
    )
    return {
        "n": n,
        "min": lo,
        "max": hi,
        "range": hi - lo,
        "mean": mean,
        "variance": var,
        "std": var**0.5,
        "q1": q1,
        "median": median,
        "q3": q3,
        "iqr": iqr,
        "lower": lower,
        "upper": upper,
        "p1": p1,
        "p5": p5,
        "p95": p95,
        "p99": p99,
        "mode": result[0] if result else None,
        "zero": zero,
        "negative": neg,
        "outliers": 0,
        "bins": [{"low": a, "high": b, "count": 0} for a, b in pairwise(endpoints)],
    }


def _frequencies(db: DuckDBPyConnection) -> dict:
    tokens = [
        {"value": value, "count": n}
        for value, n in db.execute("""
            SELECT marker,sum(n) FROM _classified WHERE marker IS NOT NULL
            GROUP BY marker ORDER BY sum(n) DESC,marker""").fetchall()
    ]
    formats = [
        {"name": fmt, "count": n}
        for fmt, n in db.execute("""
            SELECT fmt,sum(n) FROM _classified WHERE NOT missing
            GROUP BY fmt ORDER BY sum(n) DESC,fmt""").fetchall()
    ]
    rows = db.execute("""SELECT left(v,4096),n,length(v)>4096 FROM _classified
                      WHERE NOT missing ORDER BY n DESC,v LIMIT 10""").fetchall()
    top = [
        {"value": value + "…", "count": n, "truncated": True}
        if truncated
        else {"value": value, "count": n}
        for value, n, truncated in rows
    ]
    return {
        "tokens": tokens,
        "formats": formats,
        "top": top,
        "examples": [item["value"] for item in top[:5]],
    }


def _summarize(
    db: DuckDBPyConnection,
    index: int,
    header: dict,
    options: list[dict],
    inference: _Inference,
    thresholds: dict,
) -> dict:
    counts = dict(
        db.execute("SELECT category,sum(n) FROM _classified GROUP BY category").fetchall()
    )
    column = {
        "index": index,
        **inference.summary,
        "missing": sum(counts.values()) - inference.summary["filled"],
        "suggested": header["suggestion"],
        "headerIssues": header["warnings"],
        "ambiguous": options,
        **{key: counts.get(key, 0) for key in ("empty", "space", "token", "service")},
        **_frequencies(db),
    }
    if column["role"] == "number" and not inference.mixed_units:
        column["stats"] = _numeric(db, index, thresholds["iqr"])
    if column["role"] == "date" and not inference.mixed_zones:
        column["time"] = _temporal(db, inference.best)
    return column


def profile(
    db: DuckDBPyConnection,
    columns: list[str],
    settings: dict,
    progress: Callable[[int, int], None],
) -> dict:
    """Build the report in source order, preserving cancellation between batches."""
    names = headers(columns, settings["style"])
    thresholds = settings["thresholds"]
    rules = defaultdict(list)
    if "rules" in settings["steps"]:
        for rule in settings["rules"]:
            rules[rule["column"]].append(rule)

    result = {"profiles": [], "findings": [], "rules": []}
    for i, name in enumerate(columns):
        tick = partial(progress, i, len(columns))
        tick()
        policy = settings["overrides"].get(str(i), settings["global"])
        options = classify(db, i, policy, tick)
        tick()
        inference = _infer(db, name, policy["role"])
        column = _summarize(db, i, names[i], options, inference, thresholds)
        tick()
        findings, checks = apply_checks(
            db,
            column,
            thresholds,
            rules[i],
            best=inference.best,
            mixed_units=inference.mixed_units,
            mixed_zones=inference.mixed_zones,
        )
        db.execute("DROP TABLE _classified")
        result["profiles"].append(column)
        result["findings"].extend(findings)
        result["rules"].extend(checks)
        progress(i + 1, len(columns))
    return result
