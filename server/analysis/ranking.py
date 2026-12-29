"""Local top-N within each group, by frequency, distinct count or numeric sum."""

import re
import unicodedata
from decimal import Decimal

import duckdb

from server.core.errors import Problem
from server.core.sql_values import as_number, clean_text

_TOP = re.compile(
    r"(?<![\w-])(?:топ|top)\s*(?:[-‐‑–—]\s*)?(100|[1-9][0-9]?)(?=\s+[«“\"]?[^\W\d_])",
    re.I,
)
# Only automatic execution uses this conservative grammar. Any other wording
# can still be planned by the assistant. Never discard arbitrary prefixes such
# as "Exclude", a time period, or a request to compare two subsets.
_REQUEST = re.compile(
    r"(?:(?:пожалуйста|please),? )?"
    r"(?:(?:(?:покажи|напиши|назови|выведи|найди|составь|сформируй|рассчитай|построй)(?:те)?"
    r"(?: мне)?(?:,? пожалуйста,?)?|(?:show|list|find|give|tell)(?: me)?|what are) )?"
    r"(?:the )?"
)
_POPULAR = re.compile(
    r"^(?:(?:самых |наиболее )?(?:популярн|част)(?:ых|ые) |most (?:popular|common) )"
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
_MUSIC = tuple(
    map(
        re.compile,
        (
            r"genres?|жанр(?:а|ы|ов|е|ам)?(?: музыки)?",
            r"artists?|исполнител(?:ь|я|ей|и|ям)|артист(?:а|ы|ов|е|ам)?",
            r"tracks?|трек(?:а|е|и|ов|ам)?",
        ),
    )
)
_DIMENSIONS = _MUSIC + tuple(
    map(
        re.compile,
        (
            r"cit(?:y|ies)|город(?:а|е|ов|ам)?",
            r"regions?|регион(?:а|е|ы|ов|ам)?",
            r"categor(?:y|ies)|категори(?:я|и|й|ям)",
            r"products?|товар(?:а|е|ы|ов|ам)?",
        ),
    )
)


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


def rank_field(columns, text):
    """Resolve a header or one of its known inflections only if unambiguous."""
    return _field([_normal(name) for name in columns], _normal(text))


def rank_limit(question):
    """Locate just one explicit top-N parameter, independent of domain or wording.

    Only group 1 identifies the digits. All other numbers, labels and conditions
    still need the same privacy checks as in a question without a ranking.
    """
    matches = _TOP.finditer(question)
    match = next(matches, None)
    return match if next(matches, None) is None else None


def find_ranking(data, question):
    """Recognize the whole question. Never drop an unknown condition or location."""
    question = _normal(question).rstrip("?!., ")
    match = rank_limit(question)
    if not match or not _REQUEST.fullmatch(question[: match.start()]):
        return None
    phrase = _POPULAR.sub("", question[match.end() :].lstrip(), count=1)
    phrase, by_listener = _LISTENERS.subn("", phrase, count=1)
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
    return {
        "category": category,
        "group": group,
        "listener": listener,
        "limit": int(match[1]),
        "basis": basis,
    }


def run_ranking(catalog, data, spec, job):
    category, group, listener, limit = (spec[k] for k in ("category", "group", "listener", "limit"))
    measure = spec.get("measure")
    columns = [c for c in (category, group, listener, measure) if c is not None]
    allowed = {f"c{i}" for i in range(len(data["columns"]))}
    if (
        type(limit) is not int
        or not 1 <= limit <= 100
        or category is None
        or group is None
        or (listener is not None and measure is not None)
        or any(not isinstance(c, str) or c not in allowed for c in columns)
        or len(set(columns)) != len(columns)
    ):
        raise Problem("invalid")
    # Blank cells are ineligible, but distinct nonempty source labels stay distinct.
    where = " AND ".join(f"{clean_text(c)} <> ''" for c in columns)
    if measure:
        numeric = as_number(measure)
        where += f" AND {numeric} IS NOT NULL"
        score = f"sum({numeric})"
    else:
        score = f"count(DISTINCT {listener})" if listener else "count(*)"
    sql = f"""
        WITH frequencies AS (
            SELECT {group} AS grp, {category} AS item, count(*) AS records, {score} AS n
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
    warning = False
    # The query repeats the same totals for every ranked item.
    included, group_count = rows[0][-2:] if rows else (0, 0)
    for name, item, count, position, _, _ in rows:
        if position == 1:
            groups.append({"label": label(name), "items": []})
        if isinstance(count, Decimal):
            # Sort and break ties in fixed point before converting for the browser.
            amount = int(count) if count == count.to_integral_value() else float(count)
            warning |= abs(amount) >= 2**53 or Decimal(str(amount)) != count
            count = amount
        groups[-1]["items"].append({"label": label(item), "count": count})
    result = {
        **spec,
        "excluded": data["rows"] - included,
        "groupCount": group_count,
        "groups": groups,
    }
    if warning:
        result["precisionWarning"] = True
    return result
