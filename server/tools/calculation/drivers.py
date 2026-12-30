"""Decompose a difference on compatible populations using the first version as base."""

from decimal import Decimal


def drivers(kind, current, previous):
    if not previous or current.point["value"] is None or previous.point["value"] is None:
        return None
    old, new = previous.point, current.point
    if kind == "sum" and old["used"] and new["used"]:
        # First change volume while holding the old mean fixed. Then change
        # the mean at the new volume. These are arithmetic effects, not causes.
        volume = old["value"] * (new["used"] - old["used"]) / old["used"]
        return {"volume": volume, "average": new["value"] - old["value"] - volume}

    if kind not in {"avg", "share", "ratio"} or current.limited or previous.limited:
        return None
    if not previous.groups or current.groups.keys() != previous.groups.keys():
        return None
    # Match the entire population, not just the first 20 displayed groups.
    fixed, total = Decimal(0), Decimal(0)
    for label, base in previous.groups.items():
        updated = current.groups[label]
        if (
            base.value is None
            or updated.value is None
            or base.denominator <= 0
            or updated.denominator <= 0
        ):
            return None
        fixed += updated.value * base.denominator
        total += base.denominator
    at_old_weights = fixed / total
    return {"within": at_old_weights - old["value"], "mix": new["value"] - at_old_weights}
