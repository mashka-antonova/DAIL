"""Compute group, month, category and missing-value contrasts without joining tables."""

from collections import Counter, defaultdict
from itertools import combinations

import duckdb

from server.core.errors import Problem
from server.core.privacy import private
from server.tools.discovery.evidence import Point, contrast
from server.tools.discovery.profile import MAX_GROUPS, Fields, profile


def _label(value: str) -> bool:
    return len(value) <= 80 and value.isprintable() and not private(value)


def _adjacent(new: str, old: str) -> bool:
    def ordinal(key):
        year, month = key.split("-")
        return int(year) * 12 + int(month)

    return ordinal(new) == ordinal(old) + 1


def _groups(db, fields: Fields, key: str, total: int, *, monthly: bool = False):
    dimension = "calendar_month" if monthly else key
    blanks = [] if monthly else [c for c in fields.missing if c != key]
    metrics = [f"count({c}), avg({c}), median({c})" for c in fields.measures]
    metrics += [f"sum(blank_{c})" for c in blanks]
    if not metrics:
        return
    order = "ORDER BY 1 DESC LIMIT 2" if monthly else f"LIMIT {MAX_GROUPS + 1}"
    groups = db.execute(
        f"""SELECT {dimension}, count(*), {", ".join(metrics)} FROM measured
            WHERE {dimension} IS NOT NULL GROUP BY 1 {order}"""
    ).fetchall()
    if len(groups) > MAX_GROUPS or not all(_label(row[0]) for row in groups):
        return
    if monthly:
        if len(groups) != 2 or not _adjacent(groups[0][0], groups[1][0]):
            return
        groups.reverse()
    else:
        groups.sort()
    for i, c in enumerate(fields.measures):
        j = 2 + i * 3
        points = [Point(row[0], row[j], row[j + 1], median=row[j + 2]) for row in groups if row[j]]
        kind = "monthly" if monthly else "average"
        yield contrast(kind, fields.names[key], fields.names[c], points, total)
    offset = 2 + len(fields.measures) * 3
    for i, c in enumerate(blanks):
        points = [Point.share(row[0], row[1], row[offset + i]) for row in groups]
        yield contrast("missing", fields.names[key], fields.names[c], points, total)


def _categories(db, fields: Fields, left: str, right: str, total: int):
    # A sampled category can turn out to be high-cardinality. Never rank partial counts.
    rows = db.execute(
        f"""SELECT {left}, {right}, count(*) FROM measured
            WHERE {left} IS NOT NULL AND {right} IS NOT NULL GROUP BY 1, 2
            LIMIT {MAX_GROUPS**2 + 1}"""
    ).fetchall()
    sizes: Counter[str] = Counter()
    events: dict[str, Counter[str]] = defaultdict(Counter)
    for group, event, n in rows:
        if not (_label(group) and _label(event)):
            return
        sizes[group] += n
        events[event][group] += n
    if max(len(events), len(sizes)) > MAX_GROUPS:
        return
    candidates = []
    for event in sorted(events):
        points = [Point.share(g, sizes[g], events[event][g]) for g in sorted(sizes)]
        result = contrast("share", fields.names[left], fields.names[right], points, total, event)
        if result:
            candidates.append(result)
    # A yes/no field otherwise creates two mirror-image headlines.
    if candidates:
        yield max(candidates, key=lambda item: item["priority"])


def _tails(db, fields: Fields, key: str, targets: list[str], total: int):
    """Compare Y in the tails of X. Keep all ties, never split equal values."""
    low, high = db.execute(
        f"SELECT quantile_disc({key}, .25), quantile_disc({key}, .75) FROM measured"
    ).fetchone()
    if low is None or high <= low:
        return
    metrics = ", ".join(f"count({c}), avg({c}), median({c})" for c in targets)
    rows = db.execute(
        f"""SELECT {key} <= ? AS lower_tail, {metrics} FROM measured
            WHERE {key} <= ? OR {key} >= ? GROUP BY 1 ORDER BY 1 DESC""",
        [low, low, high],
    ).fetchall()
    for i, c in enumerate(targets):
        j = 1 + i * 3
        points = [
            Point(str(low if r[0] else high), r[j], r[j + 1], median=r[j + 2])
            for r in rows
            if r[j] >= 5
        ]
        if len(points) != 2:
            continue
        yield contrast("tails", fields.names[key], fields.names[c], points, total)


def _concentration(db, fields: Fields, total: int):
    """Screen nonnegative measures. The analyst still has to verify additivity."""
    for key in fields.measures:
        n, minimum, maximum, amount = db.execute(
            f"SELECT count({key}), min({key}), max({key}), sum({key}) FROM measured"
        ).fetchone()
        if n < 30 or minimum < 0 or maximum <= 0 or maximum * (n // 10) < amount * 0.35:
            continue
        top, rest = db.execute(
            f"""SELECT avg(x), median(x), count(*), sum(x), r <= ? AS is_top FROM (
                SELECT {key} AS x, row_number() OVER (ORDER BY {key} DESC) AS r
                FROM measured WHERE {key} IS NOT NULL)
                GROUP BY is_top ORDER BY is_top DESC""",
            [n // 10],
        ).fetchall()
        fraction = top[3] / amount
        if fraction < 0.35:
            continue
        points = [
            Point(label, row[2], row[0], median=row[1])
            for label, row in (("top", top), ("rest", rest))
        ]
        # Comparing medians after sorting by the outcome would only confirm the sort.
        # Instead drop one largest value without recruiting another row into the top group.
        remaining = (top[3] - maximum) / (amount - maximum) if amount > maximum else None
        result = contrast(
            "concentration",
            "",
            fields.names[key],
            points,
            total,
            concentration_check=remaining is not None and remaining >= 0.35,
        )
        if result:
            result["fraction"] = fraction
            result["withoutMax"] = remaining
            yield result


def _contrasts(db, fields: Fields, total: int):
    if not fields.groups and not fields.measures:
        return
    db.execute(f"CREATE TEMP TABLE measured AS SELECT {fields.select()} FROM src")
    for c in fields.groups:
        yield from _groups(db, fields, c, total)
    if fields.date:
        yield from _groups(db, fields, fields.date, total, monthly=True)
    for left, right in combinations(fields.groups, 2):
        yield from _categories(db, fields, left, right, total)
    for i, key in enumerate(fields.measures[:-1]):
        yield from _tails(db, fields, key, fields.measures[i + 1 :], total)
    if total >= 30:
        yield from _concentration(db, fields, total)


def scan(catalog, data: dict):
    path = catalog.snapshot(data)
    config = {
        "threads": 2,
        "memory_limit": "384MB",
        "autoinstall_known_extensions": False,
        "autoload_known_extensions": False,
    }
    try:
        with duckdb.connect(config=config) as db:
            db.read_parquet(str(path), file_row_number=True).create_view("src")
            fields = profile(db, data)
            findings = [
                {**item, "datasetId": data["id"]}
                for item in _contrasts(db, fields, data["rows"])
                if item
            ]
    except duckdb.Error as exc:
        raise Problem("analysis_failed", 503) from exc

    return {
        "datasetId": data["id"],
        "versionId": data["versionId"],
        "rows": data["rows"],
        "sample": fields.sample_size,
        "examined": len(fields.names),
        "used": [
            fields.names[c]
            for c in fields.names
            if c in fields.groups + fields.measures + fields.missing or c == fields.date
        ],
        "matches": len(findings),
    }, findings
