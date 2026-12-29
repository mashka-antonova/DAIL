"""Standardize two observed proportions to the first period's segment weights."""

import re
from fractions import Fraction

FIELDS = ["period_key", "segment_key", "successes", "eligible"]


def mix_breakdown(query, number, lang):
    # Opt in via four explicit aliases. Do not infer this contract from data or
    # treat opaque totals, partial top lists or disappearing groups as zeros.
    if (
        query["error"]
        or query["columns"] != FIELDS
        or query["truncated"]
        or re.search(r"\b(limit|offset|qualify|having|sample|fetch)\b", query["sql"], re.I)
    ):
        return None
    periods = {}
    for period, segment, successes, eligible in query["rows"]:
        if (
            period is None
            or segment is None
            or type(eligible) is not int
            or type(successes) is not int
            or not 0 <= successes <= eligible
            or not eligible
        ):
            return None
        groups = periods.setdefault(period, {})
        if segment in groups:
            return None
        groups[segment] = (successes, eligible)
    if len(periods) != 2:
        return None
    start, end = periods
    before, after = periods.values()
    if (
        type(start) is not type(end)
        or start >= end
        or len(before) < 2
        or before.keys() != after.keys()
    ):
        return None

    def rate(groups):
        hits, sizes = zip(*groups.values(), strict=True)
        return Fraction(sum(hits), sum(sizes))

    baseline, current = rate(before), rate(after)
    adjusted = sum(size * Fraction(*after[key]) for key, (_, size) in before.items()) / sum(
        size for _, size in before.values()
    )
    values = [
        baseline,
        current,
        adjusted,
        adjusted - baseline,
        current - adjusted,
        current - baseline,
    ]
    ru = lang == "ru"
    return {
        "derivedFrom": number,
        "sql": "",
        "chart": "kpi",
        "pending": False,
        "title": "Вклад состава групп" if ru else "Group mix contribution",
        "reason": (
            "Взвешиваем доли второго периода по численности групп первого. "
            "Разница с началом показывает вклад изменений внутри групп, с итогом — вклад состава."
            if ru
            else "Weight current rates by initial group sizes. Compare with the baseline for "
            "the within-group effect and with the current rate for the mix effect."
        ),
        "columns": (
            [
                "В начале, %",
                "В конце, %",
                "При прежнем составе, %",
                "Внутри групп, п. п.",
                "Состав, п. п.",
                "Всего, п. п.",
            ]
            if ru
            else [
                "Before, %",
                "After, %",
                "At original mix, %",
                "Within groups, pp",
                "Mix, pp",
                "Total, pp",
            ]
        ),
        "rows": [[float(round(100 * v, 4)) for v in values]],
        "error": None,
        "truncated": False,
    }
