"""Descriptive contrasts. Priority orders inspection, never represents a probability."""

from dataclasses import asdict, dataclass
from math import sqrt


@dataclass(frozen=True)
class Point:
    label: str
    size: int
    value: float
    hits: int | None = None
    median: float | None = None

    @classmethod
    def share(cls, label: str, size: int, hits: int):
        return cls(label, size, hits / size, hits=hits)


def _separated(high: Point, low: Point) -> bool:
    # Wilson bounds avoid a zero uncertainty estimate at 0% and 100%.
    def bound(p: Point, z: float):
        v, n = p.value, p.size
        radius = z * sqrt(v * (1 - v) / n + z**2 / (4 * n**2))
        return (v + z**2 / (2 * n) + radius) / (1 + z**2 / n)

    return bound(high, -1.96) > bound(low, 1.96)


def contrast(
    kind: str,
    dimension: str,
    measure: str,
    points: list[Point],
    rows: int,
    event: str = "",
    *,
    concentration_check: bool | None = None,
) -> dict | None:
    """Keep the largest visible gap, preserving order for months and numerical bands."""
    eligible = [p for p in points if p.size >= 3]
    if len(eligible) < 2:
        return None
    if kind in {"monthly", "tails"}:
        first, second = eligible
    else:
        first, second = max(eligible, key=lambda p: p.value), min(eligible, key=lambda p: p.value)
    high, low = sorted((first, second), key=lambda p: -p.value)
    difference = high.value - low.value
    if high.median is not None:
        effect = difference / max(abs(high.value), abs(low.value), 1e-12)
        if effect < 0.15 - 1e-12:
            return None
        robust = high.median > low.median if concentration_check is None else concentration_check
    else:
        if difference < 0.15 - 1e-12:
            return None
        effect = difference
        robust = _separated(high, low)

    support = min(first.size, second.size)
    coverage = (first.size + second.size) / rows
    score = min(effect, 1) * sqrt(min(support / 30, 1)) * sqrt(coverage)
    return {
        "kind": kind,
        "dimension": dimension,
        "measure": measure,
        "event": event,
        "points": [asdict(first), asdict(second)],
        "robust": robust,
        "priority": score * (1 if robust else 0.5),
    }
