"""Single changes to the baseline. No adjustment carries over to another test."""

from server.core.sql_values import clean_text

from .aggregate import MEDIAN, Result, mean_of_ratios, summarize
from .model import MetricSpec
from .source import evidence, mark_duplicates


def _alternatives(db, rule, grouped, base):
    used = base.total.used
    if rule.kind == "share":
        yield "alternative", "missing", {"x": "coalesce(x, 0)"}
    elif rule.kind == "distinct":
        cleaned = clean_text("x")
        yield "alternative", f"{cleaned} <> x", {"x": cleaned}
    elif rule.kind == "avg" and used:
        yield "alternative", "x IS NOT NULL", {"kind": "median"}
    elif rule.kind == "ratio" and used:
        yield "alternative", "x IS NOT NULL AND y <> 0", {}

    if rule.groupBy:
        yield "knownGroups", "label IS NULL", {"where": "label IS NOT NULL"}
        if grouped:
            cleaned = clean_text("label")
            yield "trim", f"{cleaned} <> label", {"label": cleaned}

    if rule.kind in {"sum", "avg", "ratio"} and used > 1:
        # Ties are resolved by source order, not the current physical scan order.
        rid = db.execute("""
            SELECT rid FROM facts WHERE x IS NOT NULL ORDER BY abs(x) DESC, rid LIMIT 1
        """).fetchone()[0]
        yield "dropMax", f"rid = {rid}", {"where": "rid <> ?", "args": (rid,)}

    if rule.kind in {"sum", "avg"} and not rule.subtract and used < base.total.rows:
        yield "fillZero", "missing", {"x": "CASE WHEN missing THEN 0 ELSE x END"}
        if used:
            # Keep the 13th decimal on an even number of observations.
            median = db.execute(f"SELECT {MEDIAN} FROM facts").fetchone()[0]
            yield (
                "fillMedian",
                "missing",
                {
                    "x": "CASE WHEN missing THEN ?::DECIMAL(32,13) ELSE x END",
                    "args": (median,),
                },
            )


def check(db, rule: MetricSpec, grouped: bool, base: Result, width: int) -> list[dict]:
    if not base.total.rows:
        return []
    mark_duplicates(db, width)
    duplicates = "rid IN (SELECT rid FROM duplicates)"
    options = [
        ("deduplicate", duplicates, {"where": f"NOT ({duplicates})"}),
        *_alternatives(db, rule, grouped, base),
    ]
    winner, _ = base.winner
    original = base.total.value
    tests = []
    for kind, condition, changes in options:
        affected, examples = evidence(db, condition)
        if not affected:
            if kind != "deduplicate":
                continue
            result = base
        elif kind == "alternative" and rule.kind == "ratio":
            result = mean_of_ratios(db, grouped)
        else:
            result = summarize(db, rule, grouped, **changes)
        leader, tie = result.winner
        # A purely cosmetic rename is not a new winner.
        original_group = winner.strip() if kind == "trim" and winner else winner
        value = result.total.value
        tests.append(
            {
                "kind": kind,
                "affected": affected,
                "examples": examples,
                "value": value,
                "delta": value - original if None not in (original, value) else None,
                "leader": leader,
                "tie": tie,
                "leaderChanged": (
                    leader != original_group if None not in (winner, leader) else None
                ),
            }
        )
    return tests
