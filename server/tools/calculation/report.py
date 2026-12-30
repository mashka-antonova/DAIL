"""Pair like-for-like groups, preserving the distinction between absent and empty."""

from dataclasses import dataclass
from decimal import Decimal

from .aggregate import Estimate
from .drivers import drivers
from .source import MAX_GROUPS


@dataclass
class Snapshot:
    point: dict
    groups: dict[str | None, Estimate]
    count: int
    limited: bool


def _difference(now: Decimal | None, old: Decimal | None) -> Decimal | None:
    return now - old if None not in (now, old) else None


def _groups(current: Snapshot, previous: Snapshot | None, additive: bool):
    labels = current.groups.keys() | (previous.groups.keys() if previous else set())
    if current.limited or (previous and previous.limited) or len(labels) > MAX_GROUPS:
        counts = max(current.count, previous.count if previous else 0, len(labels))
        return [], min(MAX_GROUPS + 1, counts), True

    records = []
    empty = Estimate(0, 0, None)
    for label in labels:
        now = current.groups.get(label, empty)
        old = previous.groups.get(label, empty) if previous else empty
        # A category absent from a snapshot contributes zero to an additive
        # total. A category present but without usable amounts stays unknown.
        delta = _difference(now.value, old.value)
        if additive and previous:
            if not old.rows:
                delta = now.value
            elif not now.rows and old.value is not None:
                delta = -old.value
        records.append(
            {
                "label": label,
                "value": now.value,
                "previous": old.value,
                "delta": delta,
                "rows": now.rows,
                "used": now.used,
                "previousRows": old.rows,
                "previousUsed": old.used,
            }
        )

    def priority(item):
        rank = item["value"]
        if previous:
            rank = abs(item["delta"]) if item["delta"] is not None else None
        return rank is None, -(rank or 0), item["label"] is None, item["label"]

    return sorted(records, key=priority)[:20], len(records), False


def report(current: Snapshot, previous: Snapshot | None, tests: list, kind: str) -> dict:
    old = previous.point["value"] if previous else None
    delta = _difference(current.point["value"], old)
    relative = delta * 100 / old if delta is not None and old and old > 0 else None
    groups, count, limited = _groups(current, previous, kind in {"count", "sum"})
    effects = drivers(kind, current, previous)
    warning = False

    def numbers(row, *, exact=True):
        nonlocal warning
        output = row.copy()
        for key, amount in row.items():
            if isinstance(amount, Decimal):
                number = int(amount) if amount == amount.to_integral_value() else float(amount)
                warning |= abs(number) >= 2**53
                if exact and kind in {"sum", "count", "distinct"} and key != "relative":
                    warning |= Decimal(str(number)) != amount
                output[key] = number
        return output

    return {
        "current": numbers(current.point),
        "previous": numbers(previous.point) if previous else None,
        **numbers({"delta": delta, "relative": relative}),
        "groups": [numbers(row) for row in groups],
        "groupCount": count,
        "groupsLimited": limited,
        "drivers": numbers(effects, exact=False) if effects else None,
        "tests": [numbers(test) for test in tests],
        "precisionWarning": warning,
    }
