"""Local top-N within each group. Only the two dimensions and optional ID enter the query."""

import re
import unicodedata

import duckdb

from .import_csv import Problem
from .query_engine import _clean


_TOP = re.compile(
    r"(?:(?:покажи(?: мне)?|назови|выведи|найди|составь|show(?: me)?|list|find|what are) )?"
    r"(?:the )?(?:топ|top) *[-‐‑–—]? *([1-9][0-9]{0,2}) "
    r"(?:(?:самых |наиболее )?(?:популярн|част)(?:ых|ые) |most (?:popular|common) )?(.+)"
)
_BY = re.compile(
    r" (в кажд(?:ом|ой)|для кажд(?:ого|ой)|по кажд(?:ому|ой)|по|in each|in every|for each|per|by) "
)
_LISTENERS = re.compile(
    r" (?:по (?:числу|количеству) (?:(?:уникальных|разных) )?(?:слушателей|пользователей)"
    r"|по (?:(?:уникальным|разным) )?(?:слушателям|пользователям)"
    r"|by (?:number of )?(?:(?:distinct|unique) )?(?:listeners|users))(?= |$)"
)
_PLAYS = re.compile(
    r" (?:по (?:числу|количеству) (?:прослушиваний|записей|строк)"
    r"|по (?:прослушиваниям|записям|строкам)|by (?:number of |total )?(?:plays|rows))(?= |$)"
)
_LISTENER_ID = re.compile(
    r"(?:user|listener) ?id|id (?:пользователя|слушателя)|(?:идентификатор|код) (?:пользователя|слушателя)"
)
_MUSIC = tuple(map(re.compile, (
    r"genres?|жанр(?:а|ы|ов|е|ам)?(?: музыки)?",
    r"artists?|исполнител(?:ь|я|ей|и|ям)|артист(?:а|ы|ов|е|ам)?",
    r"tracks?|трек(?:а|е|и|ов|ам)?",
)))
_DIMENSIONS = _MUSIC + tuple(map(re.compile, (
    r"cit(?:y|ies)|город(?:а|е|ов|ам)?",
    r"regions?|регион(?:а|е|ы|ов|ам)?",
    r"categor(?:y|ies)|категори(?:я|и|й|ям)",
    r"products?|товар(?:а|е|ы|ов|ам)?",
)))


def _normal(text):
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def _one(columns, match):
    candidates = [f"c{i}" for i, name in enumerate(columns) if match(name)]
    return candidates[0] if len(candidates) == 1 else None


def _field(columns, text):
    text = text.strip('«»"“”')
    if text in columns:
        return _one(columns, lambda name: name == text)
    for pattern in _DIMENSIONS:
        if pattern.fullmatch(text):
            return _one(columns, pattern.fullmatch)
    return None


def find_ranking(data, question):
    """Recognize the whole question. Never drop an unknown condition or location."""
    match = _TOP.fullmatch(_normal(question).rstrip("?!., "))
    if not match or int(match[1]) > 100:
        return None
    phrase, by_listener = _LISTENERS.subn("", match[2], count=1)
    phrase, by_play = _PLAYS.subn("", phrase, count=1)
    if by_listener and by_play:
        return None
    columns = [_normal(name) for name in data["columns"]]
    parts = _BY.split(phrase)
    if len(parts) != 3:
        return None
    left, separator, right = parts
    # "Top products by revenue" ranks a single dimension by a measure.
    # Unfamiliar field names need an explicit "per" or "in each" here.
    if separator in ("по", "by") and not any(
        pattern.fullmatch(right.strip('«»"“”')) for pattern in _DIMENSIONS
    ):
        return None
    category, group = _field(columns, left), _field(columns, right)
    if not category or not group or group == category:
        return None
    # For music, prefer reach to repeat plays unless a metric was requested.
    # Never substitute row counts for an explicit request for listeners.
    music = any(pattern.fullmatch(left.strip('«»"“”')) for pattern in _MUSIC)
    listener = None
    if by_listener or (music and not by_play):
        listener = _one([c.replace("_", " ") for c in columns], _LISTENER_ID.fullmatch)
        if listener in (category, group):
            listener = None
        if by_listener and not listener:
            return None
    basis = "explicit" if by_listener or by_play else "frequency"
    if music and basis != "explicit":
        basis = "reach" if listener else "no_listener"
    return {"category": category, "group": group, "listener": listener, "limit": int(match[1]),
            "basis": basis}


def run_ranking(catalog, data, spec, job):
    category, group, listener, limit = (spec[k] for k in ("category", "group", "listener", "limit"))
    columns = [category, group] + ([listener] if listener is not None else [])
    allowed = {f"c{i}" for i in range(len(data["columns"]))}
    if (type(limit) is not int or not 1 <= limit <= 100
            or any(not isinstance(c, str) or c not in allowed for c in columns)
            or len(set(columns)) != len(columns)):
        raise Problem("invalid")
    # Blank cells are ineligible, but distinct nonempty source labels stay distinct.
    where = " AND ".join(f"{_clean(c)} <> ''" for c in columns)
    frequency = f"count(DISTINCT {listener})" if listener else "count(*)"
    sql = f"""
        WITH frequencies AS (
            SELECT {group} AS grp, {category} AS item, count(*) AS records, {frequency} AS n
            FROM src WHERE {where} GROUP BY grp, item
        ), totals AS (
            SELECT sum(records) AS included, count(DISTINCT grp) AS group_count FROM frequencies
        ), selected AS (
            SELECT DISTINCT grp FROM frequencies ORDER BY grp LIMIT ?
        ), ranked AS (
            SELECT grp, item, n, row_number() OVER (PARTITION BY grp ORDER BY n DESC, item) AS pos
            FROM frequencies SEMI JOIN selected USING (grp)
        )
        SELECT left(grp, 513), left(item, 513), n, pos, included, group_count
        FROM ranked CROSS JOIN totals WHERE pos <= ? ORDER BY grp, pos"""
    try:
        with job.database(catalog.snapshot(data)) as db:
            rows = db.execute(sql, [min(100, 1000 // limit), limit]).fetchall()
    except duckdb.Error as exc:
        job.check()
        raise Problem("storage", 503) from exc
    job.check()
    if not rows and listener and spec["basis"] == "reach":
        # A column with a plausible name may be empty on every eligible row.
        return run_ranking(catalog, data, {**spec, "listener": None, "basis": "no_listener"}, job)

    def label(text):
        return text[:512] + "…" if len(text) > 512 else text

    groups = []
    included = group_count = 0
    for name, item, count, position, included, group_count in rows:
        if position == 1:
            groups.append({"label": label(name), "items": []})
        groups[-1]["items"].append({"label": label(item), "count": count})
    return {**spec, "excluded": data["rows"] - included, "groupCount": group_count, "groups": groups}
