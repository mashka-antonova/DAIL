"""Conservative local questions. Return an editable proposal; never generate or execute SQL."""

import re
from dataclasses import dataclass

from server.analysis.fields import PERIODS, Columns, concepts, only
from server.quality.formats import words

_METRICS = {
    "distinct": r"уникальн\w*|различн\w*|разных|distinct|unique",
    "avg": r"средн\w*|average|avg|mean",
    "median": r"медиан\w*|median",
    "min": r"мин(?:им\w*)?|min(?:imum)?",
    "max": r"макс(?:им\w*)?|max(?:imum)?",
    "sum": r"сумм\w*|итог\w*|суммарн\w*|sum|total",
    "count": r"сколько|количеств\w*|кол-во|число|числу|частот\w*|чаще|how many|number of|counts?|frequency",
}
_GROUP = re.compile(r"\b(?:по|в разрезе|в разбивке по|для кажд\w+|by|per|for each)\s+")
_TOP = re.compile(r"\b(?:топ|top|bottom|первые|первых|first)[\s-]*(\d+)?\b")
_ROWS = r"строк\w*|запис\w*|rows?|records?"
_FOLLOW = re.compile(r"^(?:(?:а|и|теперь|только|тогда|now|and|only|what about|how about)\b[\s,]*)+")
_FALLBACK = re.compile(
    r"\b(?:почему|причин\w*|влия\w*|корреляц\w*|прогноз\w*|дол[яюи]|процент\w*|"
    r"прирост\w*|разниц\w*|повторн\w*|отклонени\w*|мод[ау]|удали\w*|измени|обнови\w*|"
    r"why|cause|predict\w*|correlat\w*|share|percent\w*|growth|difference|delete|update|drop)\b|%"
)


def _matches(pattern, text):
    return re.search(r"\b(?:" + pattern + r")\b", text)


# A comparison needs a named field. Values are retained verbatim (case, spaces,
# leading zeroes) and supplied as parameters by the separate query engine.
_OPS = {
    "filled": r"не пуст\w*|заполнен\w*|is not empty|is filled",
    "empty": r"пуст\w*|не заполнен\w*|is empty",
    "contains": r"содержит|contains",
    "gte": r">=|≥|не меньше|не менее|at least",
    "lte": r"<=|≤|не больше|не более|at most",
    "ne": r"!=|<>|≠|не равно|не равен|не равна|не равны|is not",
    "eq": r"==?|равно|равен|равна|равны|equals?|is",
    "gt": r">|больше(?!\s+всего)|выше|более|greater than|more than|above",
    "lt": r"<|меньше(?!\s+всего)|ниже|менее|less than|below",
    "before": r"до|раньше|before",
    "after": r"после|позже|after",
}
_COMPARISON = re.compile(
    "|".join(
        f"(?P<{k}>"
        + "|".join(r"\b" + op + r"\b" if op[0].isalpha() else op for op in v.split("|"))
        + ")"
        for k, v in _OPS.items()
    ),
    re.IGNORECASE,
)
_WHERE = re.compile(r"\b(?:где|если|при|только|where|with|only|у которых)\s+", re.IGNORECASE)
_NUMBER = re.compile(r"[+-]?\d+(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d+)?")
_DATE = re.compile(r"\d{4}-\d\d-\d\d|\d{1,2}\.\d{1,2}\.\d{4}")


def _condition(text, columns):
    match = _COMPARISON.search(text)
    if not match:
        return None
    left, value = text[: match.start()].strip(), text[match.end() :].strip()
    column = columns.field(left)
    op = match.lastgroup
    if not column:
        return None
    if op in ("empty", "filled"):
        if value:
            return None
    elif len(value) >= 2 and (value[0], value[-1]) in {
        ('"', '"'),
        ("'", "'"),
        ("«", "»"),
        ("“", "”"),
    }:
        if value[-1] in value[1:-1]:
            return None
        value = value[1:-1]
    elif (
        not value or _matches(r"или|и|по|by|or|and", value.casefold()) or _COMPARISON.search(value)
    ):
        return None
    if op in ("gt", "gte", "lt", "lte"):
        if column in columns.dates and op in ("gt", "lt") and _DATE.fullmatch(value):
            op = "before" if op == "lt" else "after"
        elif not _NUMBER.fullmatch(value):
            return None
    if op in ("before", "after") and not _DATE.fullmatch(value):
        return None
    return {"column": column, "op": op, "value": value}


def _filters(text, columns):
    marker = _WHERE.search(text)
    if marker:
        core, tail = text[: marker.start()], text[marker.end() :]
        tail = _WHERE.sub("", tail, count=1) if _WHERE.match(tail) else tail
    elif match := _COMPARISON.search(text):
        left = text[: match.start()].rstrip()
        # Support "Покажи строки с ценой > 100" and "count rows, price > 100".
        cuts = [0, *(m.end() for m in re.finditer(r"[\s,]+", left))]
        start = next((i for i in cuts[-12:] if columns.field(left[i:])), None)
        if start is None:
            return text, None
        core, tail = text[:start], text[start:]
    else:
        return text, []
    clauses = re.split(r"\s+(?:и|and)\s+", tail, maxsplit=4, flags=re.IGNORECASE)
    if len(clauses) > 4:
        return core, None
    entries = [_condition(c, columns) for c in clauses]
    if not all(entries):
        return core, None
    return core, entries


def follows_previous(question):
    text = question.strip().casefold()
    return bool(_FOLLOW.match(text) or _GROUP.match(text))


@dataclass(frozen=True, slots=True)
class _Intent:
    text: str
    parts: list[str]
    metric: str | None
    period: str | None
    row_words: bool
    rank: bool
    smallest: bool
    top: bool


def _parse_intent(q: str, spec: dict) -> _Intent | str:
    """Read operators and ordering. On ambiguity return a reason for manual review."""
    if _FALLBACK.search(q):
        return "unsupported"
    if _matches(r"успешн\w*|лучш\w*|best|successful", q):
        return "metric"
    top = _TOP.search(q)
    if top:
        if top[1]:
            if len(top[1]) > 3 or not 1 <= int(top[1]) <= 100:
                return "unsupported"
            spec["limit"] = int(top[1])
        q = q[: top.start()] + " " + q[top.end() :]
    # The query limit applies to groups only. A row list is paginated, never truncated.
    if re.search(r"\b\d+\s+(?:" + _ROWS + r")\b", q):
        return "unsupported"
    # Do not silently drop restrictions such as a year, date range or unparsed category.
    if _matches(
        r"за|кроме|исключая|без|или|между|свыше|except|between|from|excluding|or|\d{4}|"
        r"вчера|сегодня|прошл\w*|последн\w*|today|yesterday|last|оплач\w*|неоплач\w*|"
        r"отмен[её]\w*|положительн\w*|отрицательн\w*|ненулев\w*|paid|cancelled|positive|negative",
        q,
    ):
        return "filter"
    if re.search(
        r"\b(?:в|на|для|с|in|for)\s+(?!кажд\w*\b|како\w*\b|разрезе\b|разбивке\b|each\b|which\b|наибольш\w*|наименьш\w*)\w+",
        q,
    ):
        return "filter"
    if _matches(r"и|and", q):
        return "ambiguous"

    metrics = {key for key, pattern in _METRICS.items() if _matches(pattern, q)}
    row_words = bool(_matches(_ROWS, q))
    if len(metrics) > 1:
        if "count" in metrics and ("distinct" in metrics or not row_words):
            metrics.remove("count")
        if "sum" in metrics and (row_words or not _matches(r"сумм[ау]|sum", q)):
            metrics.remove("sum")
    if len(metrics) > 1:
        return "ambiguous"
    metric = only(metrics)
    rank = top or _matches(
        r"лидир\w*|лидер\w*|больше всего|меньше всего|наибольш\w*|наименьш\w*|highest|most|lowest|least",
        q,
    )
    smallest = (top and top[0].startswith("bottom")) or _matches(
        r"низк\w*|меньше всего|наименьш\w*|lowest|least|ascending|возрастанию", q
    )
    periods = [k for k, p in PERIODS.items() if _matches(p, q)]
    if len(periods) > 1:
        return "date"
    period = periods[0] if periods else None
    if not period and _matches(r"динамик\w*|тренд\w*|trend|over time", q):
        return "date"
    split = _GROUP.split(q)
    if len(split) > 2:
        return "ambiguous"

    return _Intent(q, split, metric, period, row_words, bool(rank), bool(smallest), bool(top))


def _group(intent: _Intent, columns: Columns, spec: dict) -> tuple[set[str] | None, str | None]:
    """Separate the grouping dimension from candidate measures, retaining partial matches."""
    q, split, period = intent.text, intent.parts, intent.period
    missing = None
    if period:
        # "выручка по месяцам", "помесячная выручка", "monthly sales".
        mentioned = columns.find(q)
        date_names = mentioned & columns.dates
        date = only(date_names or columns.dates)
        spec.update(group=date, period=period, sort="key")
        if not intent.top:
            spec["limit"] = 100
        if not date:
            missing = "date"
        targets = mentioned - date_names
    elif len(split) == 2:
        left, right = map(columns.find, split)
        reverse = (
            intent.rank
            and (left or not right)
            and (
                any(_matches(pattern, split[1]) for pattern in _METRICS.values())
                or (right and right <= columns.numbers)
                or _matches(r"продаж\w*|выручк\w*|sales|revenue", split[1])
            )
        )
        groups, targets = (left, right) if reverse else (right, left)
        spec.update(group=only(groups), period="none", sort="desc")
        if len(groups) != 1:
            missing = "group"
    else:
        targets = columns.find(q)
        if intent.rank or _matches(r"чаще|most common|frequen\w*", q):
            dimensions = targets - columns.numbers
            if len(dimensions) == 1:
                spec.update(group=only(dimensions), period="none", sort="desc")
                targets -= dimensions
            elif not spec["group"]:
                return None, "group"
    if intent.smallest:
        spec["sort"] = "asc"
    elif intent.rank:
        spec["sort"] = "desc"

    return targets, missing


def _finish(
    intent: _Intent,
    columns: Columns,
    spec: dict,
    targets: set[str],
    missing: str | None,
    *,
    follow: bool,
    filtered: bool,
) -> tuple[dict, str | None]:
    """Apply the metric and resolve a missing field only when the choice is unique."""
    q, split, period = intent.text, intent.parts, intent.period
    metric, row_words, rank = intent.metric, intent.row_words, intent.rank
    if not metric:
        if row_words or (
            _matches(r"покажи|найди|выведи|show|list|find", q) and not targets and filtered
        ):
            metric = "rows"
        elif "sales" in concepts(words(q)) or (
            targets and targets <= columns.by_hint["sales"] and not follow
        ):
            metric = "sum"
        elif follow and ((spec["group"] and (period or len(split) == 2)) or rank):
            metric = spec["metric"]
        elif rank or targets or spec["group"]:
            return spec, "metric"
        else:
            return spec, "unsupported"
    prior_measure = spec["measure"]
    spec.update(metric=metric, measure=None)
    if metric == "rows":
        if rank:
            return spec, "unsupported"
        if spec["group"] or targets:
            return spec, "ambiguous"
        return spec, missing
    if metric == "count":
        if targets and not row_words:
            if not spec["group"] and _matches(r"частот\w*|чаще|frequenc\w*", q):
                spec["group"] = only(targets)
                return spec, None if spec["group"] else "group"
            return spec, "metric"
        if (
            not row_words
            and not follow
            and not _matches(r"сколько всего|count all", q)
            and not filtered
        ):
            return spec, "metric"
        return spec, missing
    if metric == "distinct" and row_words:
        return spec, "measure"
    if not targets:
        # Carry over a measure only when no other one was requested.
        bare = re.sub(
            r"\b(?:" + _METRICS[metric] + r"|покажи|найди|посчитай|какое|show|find|calculate)\b",
            "",
            split[0],
        )
        if not bare.strip():
            if follow and prior_measure:
                targets = {prior_measure}
            elif metric != "distinct" and len(columns.numbers) == 1:
                targets = columns.numbers
    spec["measure"] = only(targets)
    if missing:
        return spec, missing
    if not spec["measure"]:
        return spec, "measure"
    return spec, None


def infer(data, question, fields, previous=None):
    """Infer a plan for the current table. A non-empty reason requires confirmation."""
    spec = {
        "metric": "count",
        "measure": None,
        "group": None,
        "period": "none",
        "sort": "desc",
        "limit": 10,
        "filters": [],
    }
    columns = Columns(data["columns"], fields)
    text = re.sub(r"^what is\s+", "", question.strip().rstrip("?!., "), flags=re.IGNORECASE)
    follow = bool(previous) and follows_previous(text)
    if follow:
        spec.update({key: previous[key] for key in spec if key in previous})
    clear = re.search(
        r"\b(?:без фильтр\w*|убери фильтр\w*|without filters?|remove filters?)\b",
        text,
        re.IGNORECASE,
    )
    if clear:
        text = text[: clear.start()] + text[clear.end() :]
        spec["filters"] = []
    core, conditions = _filters(text, columns)
    if conditions is None:
        return spec, "filter"
    if conditions:
        spec["filters"] = conditions
    q = _FOLLOW.sub("", columns.mask_titles(core.strip(", ")).casefold())
    q = re.sub(r"\b(?:в (?:этой )?таблице|in (?:the |this )?table)\b", "", q)
    if not q and follow and (conditions or clear):
        return spec, None
    intent = _parse_intent(q, spec)
    if isinstance(intent, str):
        return spec, intent
    targets, missing = _group(intent, columns, spec)
    if targets is None:
        return spec, missing
    return _finish(
        intent, columns, spec, targets, missing, follow=follow, filtered=bool(conditions)
    )
