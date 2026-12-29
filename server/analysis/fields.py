"""Resolve exact headings, dictionary labels and unambiguous semantic hints."""

import re
from collections import defaultdict

from server.quality.formats import identifier, words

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
PERIODS = {
    "month": r"месяц\w*|помесячн\w*|month(?:s|ly)?",
    "year": r"год(?:ы|а|ам)?|лет|ежегодно|year(?:s|ly)?|annual(?:ly)?",
    "quarter": r"квартал\w*|поквартально|quarter(?:s|ly)?",
    "day": r"дням|день|дни|подневно|ежедневно|days?|daily",
}


def concepts(tokens):
    return {k for word in tokens for k, pattern in _HINTS.items() if pattern.fullmatch(word)}


class Columns:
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
                hints = concepts(tokens)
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
        hints = concepts(t for i, t in enumerate(tokens) if i not in taken)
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
            return only(self.by_name[names])
        return only(self.find(phrase)) if len(names) == 1 else None


def only(candidates):
    return next(iter(candidates)) if len(candidates) == 1 else None


def field_for_term(names, term):
    """Resolve a single ambiguous noun using the same concepts as local queries."""
    tokens = words(term)
    if len(tokens) != 1:
        return None
    result = Columns(names, []).field(term)
    if result:
        return result
    for pattern in PERIODS.values():
        if re.fullmatch(pattern, tokens[0]):
            return only(
                [
                    f"c{i}"
                    for i, name in enumerate(names)
                    if re.fullmatch(pattern, name.strip().casefold())
                ]
            )
    return None
