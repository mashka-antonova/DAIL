"""Conservative local questions. Return an editable proposal; never generate or execute SQL."""

import re
from collections import defaultdict

from .profile_formats import identifier, words

# Exact column names and the user's labels always take priority over these hints.
_HINTS = {
    "sales": r"продаж\w*|выручк\w*|оборот\w*|sales?|revenue|turnover",
    "amount": r"сумм\w*|amount",
    "price": r"цен(?:а|ы|у|е|ой|ам|ах)|стоимост\w*|prices?",
    "profit": r"прибыл\w*|profits?",
    "quantity": r"количеств\w*|qty|quantity|units",
    "channel": r"канал\w*|channels?",
    "region": r"регион\w*|regions?",
    "country": r"стран[аеыу]|странам|countr(?:y|ies)",
    "city": r"город\w*|cit(?:y|ies)",
    "shop": r"магазин\w*|shops?|stores?",
    "customer": r"покупател\w*|клиент\w*|customers?|clients?|buyers?",
    "product": r"товар\w*|продукт\w*|products?|items?|sku",
    "category": r"категори\w*|categor(?:y|ies)",
    "order": r"заказ\w*|orders?",
    "status": r"статус\w*|status",
    "date": r"дат[аеуы]|dates?",
    "campaign": r"кампани\w*|campaigns?",
}
_HINTS = {key: re.compile(value) for key, value in _HINTS.items()}
_NUMBERS = {"integer", "decimal", "money", "percent", "numeric", "monetary_amount", "quantity"}
_DATES = {"date", "datetime"}
_PERIODS = {
    "month": r"месяц\w*|помесячн\w*|month(?:s|ly)?",
    "year": r"год(?:ы|а|ам)?|лет|ежегодно|year(?:s|ly)?|annual(?:ly)?",
    "quarter": r"квартал\w*|поквартально|quarter(?:s|ly)?",
    "day": r"дням|день|дни|подневно|ежедневно|days?|daily",
}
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


def _concepts(tokens):
    return {k for word in tokens for k, pattern in _HINTS.items() if pattern.fullmatch(word)}


class _Columns:
    def __init__(self, names, fields):
        self.by_name = defaultdict(set)
        self.by_hint = defaultdict(set)
        self.quoted = {}
        self.dates, self.numbers = set(), set()
        for i, name in enumerate(names):
            key = f"c{i}"
            field = fields[i] if i < len(fields) else {}
            card = field.get("card") or {}
            for title in (name, card.get("label"), field.get("original")):
                if not title or not (tokens := words(title)):
                    continue
                self.by_name[tuple(tokens)].add(key)
                hints = _concepts(tokens)
                # "order date" is a date, not an order identifier.
                if "date" in hints:
                    hints = {"date"}
                elif len(hints) > 1 and hints & {"sales", "amount", "price", "quantity"}:
                    hints -= {"order", "product", "customer"}
                for hint in hints:
                    self.by_hint[hint].add(key)
            kind = card.get("semantic", "unknown")
            if kind == "unknown":
                kind = field.get("suggestion")
            if kind in _DATES or field.get("type") in _DATES or key in self.by_hint["date"]:
                self.dates.add(key)
            if (kind in _NUMBERS or field.get("type") in _NUMBERS) and not (
                kind == "identifier" or identifier(name)
            ):
                self.numbers.add(key)

    def mask_titles(self, text):
        # A quoted heading like «Сумма по чеку» is one field, not two operations.
        def replace(m):
            name = tuple(words(m[1]))
            if name not in self.by_name:
                return m[0]
            token = f"dailfield{m.start()}x"
            while (token,) in self.by_name or token in text:
                token += "x"
            self.quoted[token] = self.by_name[name]
            return token

        return re.sub(r'[«“"]([^»”"]+)[»”"]', replace, text)

    def find(self, phrase):
        tokens = words(phrase)
        if quoted := [self.quoted[t] for t in tokens if t in self.quoted]:
            return set().union(*quoted)
        # Match multi-word labels before their component words. Keep ties ambiguous.
        found, taken = set(), set()
        for name in sorted(self.by_name, key=len, reverse=True):
            for i, word in enumerate(tokens):
                if word != name[0] or i in taken:
                    continue
                span = range(i, i + len(name))
                if not taken.intersection(span) and tuple(tokens[i : i + len(name)]) == name:
                    taken.update(span)
                    found.update(self.by_name[name])
        hints = _concepts(t for i, t in enumerate(tokens) if i not in taken)
        # "сумма продаж" names sales, not a second column called "amount".
        if found or hints - {"amount", "quantity"}:
            hints.discard("amount")
            hints.discard("quantity")
        if not found and hints == {"sales"} and not self.by_hint["sales"]:
            hints = {"amount"}
        for hint in hints:
            found.update(self.by_hint[hint])
        return found

    def field(self, phrase):
        names = tuple(words(phrase))
        if names in self.by_name:
            return _only(self.by_name[names])
        return _only(self.find(phrase)) if len(names) == 1 else None


def _only(candidates):
    return next(iter(candidates)) if len(candidates) == 1 else None


def field_for_term(names, term):
    """Resolve a single ambiguous noun using the same concepts as local queries."""
    tokens = words(term)
    if len(tokens) != 1:
        return None
    result = _Columns(names, []).field(term)
    if result:
        return result
    for pattern in _PERIODS.values():
        if re.fullmatch(pattern, tokens[0]):
            return _only([f"c{i}" for i, name in enumerate(names)
                          if re.fullmatch(pattern, name.strip().casefold())])
    return None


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
    columns = _Columns(data["columns"], fields)
    text = re.sub(r"^what is\s+", "", question.strip().rstrip("?!., "), flags=re.IGNORECASE)
    follow = previous and follows_previous(text)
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
    if _FALLBACK.search(q):
        return spec, "unsupported"
    if _matches(r"успешн\w*|лучш\w*|best|successful", q):
        return spec, "metric"
    top = _TOP.search(q)
    if top:
        if top[1]:
            if len(top[1]) > 3 or not 1 <= int(top[1]) <= 100:
                return spec, "unsupported"
            spec["limit"] = int(top[1])
        q = q[: top.start()] + " " + q[top.end() :]
    # The query limit applies to groups only. A row list is paginated, never truncated.
    if re.search(r"\b\d+\s+(?:" + _ROWS + r")\b", q):
        return spec, "unsupported"
    # Do not silently drop restrictions such as a year, date range or unparsed category.
    if _matches(
        r"за|кроме|исключая|без|или|между|свыше|except|between|from|excluding|or|\d{4}|"
        r"вчера|сегодня|прошл\w*|последн\w*|today|yesterday|last|оплач\w*|неоплач\w*|"
        r"отмен[её]\w*|положительн\w*|отрицательн\w*|ненулев\w*|paid|cancelled|positive|negative",
        q,
    ):
        return spec, "filter"
    if re.search(
        r"\b(?:в|на|для|с|in|for)\s+(?!кажд\w*\b|како\w*\b|разрезе\b|разбивке\b|each\b|which\b|наибольш\w*|наименьш\w*)\w+",
        q,
    ):
        return spec, "filter"
    if _matches(r"и|and", q):
        return spec, "ambiguous"

    metrics = {key for key, pattern in _METRICS.items() if _matches(pattern, q)}
    row_words = _matches(_ROWS, q)
    if len(metrics) > 1:
        if "count" in metrics and ("distinct" in metrics or not row_words):
            metrics.remove("count")
        if "sum" in metrics and (row_words or not _matches(r"сумм[ау]|sum", q)):
            metrics.remove("sum")
    if len(metrics) > 1:
        return spec, "ambiguous"
    metric = _only(metrics)
    rank = top or _matches(
        r"лидир\w*|лидер\w*|больше всего|меньше всего|наибольш\w*|наименьш\w*|highest|most|lowest|least",
        q,
    )
    smallest = (top and top[0].startswith("bottom")) or _matches(
        r"низк\w*|меньше всего|наименьш\w*|lowest|least|ascending|возрастанию", q
    )
    periods = [k for k, p in _PERIODS.items() if _matches(p, q)]
    if len(periods) > 1:
        return spec, "date"
    period = periods[0] if periods else None
    if not period and _matches(r"динамик\w*|тренд\w*|trend|over time", q):
        return spec, "date"
    split = _GROUP.split(q)
    if len(split) > 2:
        return spec, "ambiguous"
    missing = None
    if period:
        # "выручка по месяцам", "помесячная выручка", "monthly sales".
        mentioned = columns.find(q)
        date_names = mentioned & columns.dates
        date = _only(date_names or columns.dates)
        spec.update(group=date, period=period, sort="key")
        if not top:
            spec["limit"] = 100
        if not date:
            missing = "date"
        targets = mentioned - date_names
    elif len(split) == 2:
        left, right = map(columns.find, split)
        reverse = (
            rank
            and (left or not right)
            and (
                any(_matches(pattern, split[1]) for pattern in _METRICS.values())
                or (right and right <= columns.numbers)
                or _matches(r"продаж\w*|выручк\w*|sales|revenue", split[1])
            )
        )
        groups, targets = (left, right) if reverse else (right, left)
        spec.update(group=_only(groups), period="none", sort="desc")
        if len(groups) != 1:
            missing = "group"
    else:
        targets = columns.find(q)
        if rank or _matches(r"чаще|most common|frequen\w*", q):
            dimensions = targets - columns.numbers
            if len(dimensions) == 1:
                spec.update(group=_only(dimensions), period="none", sort="desc")
                targets -= dimensions
            elif not spec["group"]:
                return spec, "group"
    if smallest:
        spec["sort"] = "asc"
    elif rank:
        spec["sort"] = "desc"
    if not metric:
        if row_words or (
            _matches(r"покажи|найди|выведи|show|list|find", q) and not targets and conditions
        ):
            metric = "rows"
        elif (
            "sales" in _concepts(words(q))
            or targets
            and targets <= columns.by_hint["sales"]
            and not follow
        ):
            metric = "sum"
        elif follow and (spec["group"] and (period or len(split) == 2) or rank):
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
                spec["group"] = _only(targets)
                return spec, None if spec["group"] else "group"
            return spec, "metric"
        if (
            not row_words
            and not follow
            and not _matches(r"сколько всего|count all", q)
            and not conditions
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
    spec["measure"] = _only(targets)
    if missing:
        return spec, missing
    if not spec["measure"]:
        return spec, "measure"
    return spec, None
