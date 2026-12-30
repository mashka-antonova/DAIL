"""Compute totals directly from rows, including for non-additive metrics."""

from collections import defaultdict
from dataclasses import dataclass
from decimal import Decimal

from .model import MetricSpec

MEDIAN = """(
    quantile_disc(x, 0.5 ORDER BY x ASC) + quantile_disc(x, 0.5 ORDER BY x DESC)
) * 0.5"""


@dataclass(frozen=True)
class Estimate:
    rows: int
    used: int
    value: Decimal | None
    numerator: Decimal | int | None = None
    denominator: Decimal | int | None = None


@dataclass
class Result:
    total: Estimate
    groups: dict[str | None, Estimate]

    @property
    def winner(self) -> tuple[str | None, bool]:
        # A missing group participates in the total but has no business label.
        eligible = {
            key: row.value
            for key, row in self.groups.items()
            if key is not None and row.value is not None and row.used
        }
        if not eligible:
            return None, False
        best = max(eligible.values())
        winners = [key for key, value in eligible.items() if value == best]
        return (winners[0], False) if len(winners) == 1 else (None, True)


def _terms(kind: str) -> tuple[str, str]:
    # Divide in Decimal: DuckDB "/" converts fixed-point operands to DOUBLE.
    return {
        "count": ("count(*)", "1"),
        "distinct": ("count(DISTINCT x)", "1"),
        "sum": ("sum(x)", "1"),
        "avg": ("sum(x)", "count(x)"),
        "share": ("sum(x)", "count(x)"),
        "ratio": ("sum(x)", "sum(y) FILTER (WHERE x IS NOT NULL)"),
        "median": (MEDIAN, "1"),
    }[kind]


def summarize(
    db,
    spec: MetricSpec,
    grouped: bool,
    *,
    kind: str | None = None,
    x: str = "x",
    label: str = "label",
    where: str = "true",
    args: tuple = (),
) -> Result:
    numerator, denominator = _terms(kind or spec.kind)
    key = "grouping(label), label" if grouped else "1, NULL::VARCHAR"
    grouping = "GROUP BY GROUPING SETS ((label), ())" if grouped else ""
    rows = db.execute(
        f"""SELECT {key}, count(*), count(x), {numerator}, {denominator}
            FROM (SELECT {x} AS x, {label} AS label, y FROM facts WHERE {where})
            {grouping}""",
        args,
    ).fetchall()
    scale = 100 if spec.kind in {"ratio", "share"} else 1
    groups = {}
    for overall, name, n, used, top, bottom in rows:
        amount = Decimal(top) * scale / bottom if top is not None and bottom else None
        if spec.kind in {"share", "ratio", "avg"}:
            estimate = Estimate(n, used, amount, top, bottom)
        else:
            estimate = Estimate(n, used, amount)
        if overall:
            total = estimate
        else:
            groups[name] = estimate
    return Result(total, groups)


def mean_of_ratios(db, grouped: bool) -> Result:
    """Alternative estimand. Sum equal-denominator fractions before division."""
    # Keep divisions in Decimal, even if a large refund nearly cancels a sale.
    # Here DuckDB's fixed-point text export is faster than per-cell Decimal
    # conversion. Identical denominators require only one division per group.
    cursor = db.execute(f"""
        SELECT {"label" if grouped else "NULL"}, sum(x)::VARCHAR, y::VARCHAR, count(*)
        FROM facts
        WHERE x IS NOT NULL AND y <> 0
        GROUP BY {"label, " if grouped else ""}y
    """)
    sums = defaultdict(Decimal)
    counts = defaultdict(int)
    while batch := cursor.fetchmany(8192):
        for key, x, y, count in batch:
            sums[key] += 100 * Decimal(x) / Decimal(y)
            counts[key] += count
    n = sum(counts.values())
    total = Estimate(n, n, sum(sums.values()) / n if n else None)
    groups = {}
    if grouped:
        groups = {key: Estimate(m, m, sums[key] / m) for key, m in counts.items()}
    return Result(total, groups)
