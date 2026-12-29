"""Local evidence for a table's grain. Raw values never leave DuckDB here."""

import re
from itertools import combinations, islice
from pathlib import Path

import duckdb

from server.core.database import database
from server.core.errors import Problem
from server.core.sql_values import clean_text
from server.quality.formats import identifier, words


def asks_grain(question):
    """Distinguish a question about the unit of observation from fetching rows."""
    text = " ".join(words(question)).replace("ё", "е")
    if re.search(
        r"\b(?:гранулярност\w*|единиц\w+ наблюдения|уровень детализации|"
        r"grain|granularity|unit of (?:analysis|observation))\b",
        text,
    ):
        return True
    row = r"\b(?:строк[аеу]|запись|записи|row|record)\b"
    if not re.search(row, text) or re.search(row + r" (?:no|number |номер )?\d+\b", text):
        return False
    return bool(
        re.search(
            r"\b(?:что (?:это|такое|за|представля\w*(?: собой)?|значит|означа\w*|"
            r"описыва\w*|содерж\w*|отража\w*|в)|объясни|опиши|смысл|"
            r"what (?:does|is)|meaning of|describe)"
            r" (?:одн\w* |кажд\w* |a |one |each |single |a single )?" + row,
            text,
        )
        or re.search(row + r" (?:represent\w*|stand for|mean\w*|означает|описывает)\b", text)
    )


def _text(ru, en):
    return {"ru": ru, "en": en}


# Clues from names, not claims about the source or its units. More specific
# phrases take precedence, e.g. income_type is not a monetary amount.
_HINTS = (
    (
        r"income (?:type|source)|(?:тип|источник) дохода",
        "category",
        "Источник или вид дохода.",
        "Type or source of income.",
    ),
    (
        r"family status|marital status|семейное положение",
        "category",
        "Семейное положение.",
        "Marital or family status.",
    ),
    (
        r"education|образование|уровень образования",
        "category",
        "Уровень или вид образования.",
        "Educational attainment or type of education.",
    ),
    (r"gender|sex|пол", "category", "Пол или гендерная категория.", "Sex or gender category."),
    (
        r"children|дети|(?:число|количество) детей",
        "quantity",
        "Число детей. Уточни, кого учитывает источник.",
        "Child count. Check who is included.",
    ),
    (
        r"age|возраст|dob years",
        "quantity",
        "Предположительно возраст в годах. Сверь с датой рождения.",
        "Possibly age in years. Check against the date of birth.",
    ),
    (
        r"days employed|стаж в днях",
        "quantity",
        "Продолжительность занятости в днях. Проверь знак и единицу.",
        "Duration of employment in days. Check the sign and unit.",
    ),
    (
        r"(?:total |monthly |annual )?income|(?:общий |ежемесячный )?доход",
        "monetary_amount",
        "Доход. Для сравнения нужны валюта и период.",
        "Income. Check the currency and period.",
    ),
    (
        r"debt|долг|задолженность",
        "unknown",
        "Сведения о задолженности. Проверь, это сумма или код признака.",
        "Debt information. Check whether it is an amount or a flag.",
    ),
    (
        r"(?:loan )?purpose|цель(?: кредита)?",
        "category",
        "Указанная цель. Проверь, к чему она относится.",
        "Stated purpose. Check what it refers to.",
    ),
    (
        r"revenue|sales|выручка|продажи",
        "monetary_amount",
        "Объём продаж. Проверь единицу и учёт возвратов.",
        "Sales. Check the unit and returns policy.",
    ),
    (
        r"(?:unit )?price|цена",
        "monetary_amount",
        "Цена. Проверь, за какое количество она указана.",
        "Price. Check the quantity it covers.",
    ),
    (
        r"channel|канал",
        "category",
        "Канал взаимодействия или продажи.",
        "Interaction or sales channel.",
    ),
)


_DEFAULTS = {
    "identifier": ("Код для сопоставления записей.", "Code for matching records."),
    "quantity": ("Количество. Уточни единицу подсчёта.", "Count. Check what is counted."),
    "numeric": ("Числовой показатель. Уточни единицу.", "Numeric measure. Check the unit."),
    "monetary_amount": ("Сумма. Уточни валюту.", "Monetary amount. Check the currency."),
    "percentage": ("Процент. Уточни базу расчёта.", "Percentage. Check the denominator."),
    "category": ("Признак для группировки записей.", "Category for grouping records."),
    "geography": ("Географический признак.", "Geographical attribute."),
    "date": ("Календарная дата.", "Calendar date."),
    "datetime": ("Дата и время. Уточни часовой пояс.", "Date and time. Check the time zone."),
    "boolean": ("Признак с двумя состояниями.", "Flag with two states."),
    "text": ("Текстовое поле. Смысл требует уточнения.", "Text field. Confirm its meaning."),
    "unknown": ("Назначение поля требует уточнения.", "The field's meaning needs clarification."),
}


def _describe(field, name):
    card = field.get("card", {})
    title = card.get("label") or name
    semantic = card.get("semantic", "unknown")
    manual = semantic != "unknown"
    if not manual:
        semantic = "identifier" if identifier(title) else field.get("suggestion", "unknown")
    hint = None
    if semantic != "identifier":
        for pattern, kind, ru, en in _HINTS:
            if re.fullmatch(pattern, " ".join(words(title))):
                if not manual:
                    semantic = kind
                if kind == semantic:
                    hint = _text(ru, en)
                break
    saved = card.get("description", "").strip()
    if saved:
        return semantic, _text(saved, saved)
    return semantic, hint or _text(*_DEFAULTS[semantic])


# Only labelled IDs can justify entity-specific wording. A measure or date
# may also be unique in one version. This alone does not establish its grain.
_ENTITIES = (
    ({"application", "заявка", "заявки"}, "заявку", "application"),
    (
        {"transaction", "транзакция", "операция", "операции", "транзакции"},
        "операцию",
        "transaction",
    ),
    ({"order", "заказ", "заказа"}, "заказ", "order"),
    ({"loan", "кредит", "кредита"}, "кредит", "loan"),
    ({"customer", "client", "клиент", "клиента", "покупателя"}, "клиента", "customer"),
    ({"product", "товар", "товара", "sku"}, "товар", "product"),
    ({"user", "пользователь", "пользователя"}, "пользователя", "user"),
)


def _interpret(rows, fields, keys, clues):
    if not rows:
        return _text("В таблице нет строк для проверки.", "There are no rows to inspect."), []
    for key in keys:
        if len(key) == 1 and fields[int(key[0][1:])]["semantic"] == "identifier":
            for names, ru, en in _ENTITIES:
                if clues[key[0]] & names:
                    return _text(
                        f"Вероятно, строка описывает {ru}. Код заполнен и не повторяется в этой "
                        "версии. Проверь по описанию источника, кому или чему присваивают код.",
                        f"A row may describe one {en}. The code is complete and unique in this "
                        "version. Check what the source assigns it to.",
                    ), key
    pair = next((key for key in keys if len(key) == 2), None)
    if pair:
        return _text(
            "Строку отличает сочетание двух кодов. По отдельности они повторяются. "
            "Проверь, что именно источник учитывает для каждой пары.",
            "A pair of codes identifies each row. Each code repeats on its own. "
            "Check what the source records for each pair.",
        ), pair

    def matching(*tokens):
        return [col for col in clues if clues[col].intersection(tokens)]

    people = matching("age", "dob", "gender", "children", "возраст", "дети", "пол", "детей")
    finance = matching(
        "income", "debt", "loan", "доход", "дохода", "кредит", "долг", "задолженность"
    )
    if people and finance and len(set(people + finance)) > 1:
        return _text(
            "Похоже, строка описывает анкету человека с финансовыми сведениями. "
            "Без уточнения источника нельзя отличить человека от отдельной заявки. "
            "Один человек мог попасть в таблицу несколько раз.",
            "A row looks like an individual profile with financial details. "
            "It could describe a person or a separate application. One person may appear "
            "more than once.",
        ), list(dict.fromkeys(people[:2] + finance[:3]))
    sales = matching("sales", "revenue", "продажи", "выручка")
    if sales:
        return _text(
            "Вероятно, строка содержит данные о продажах. Это может быть отдельная покупка, "
            "позиция чека или итог за период. Для подсчёта покупок нужен номер чека или заказа.",
            "A row may describe sales. It could be a purchase, one line item or a period total. "
            "Use a receipt or order ID to count purchases.",
        ), sales[:2]
    ids = [f["columnId"] for f in fields if f["semantic"] == "identifier"]
    if rows > 1 and ids and not any([col] in keys for col in ids):
        return _text(
            "Коды повторяются или пропущены. По ним нельзя установить, что каждая строка "
            "соответствует отдельному объекту. Уточни, какой объект или событие записывает источник.",
            "Codes repeat or are missing. They cannot establish one distinct entity per row. "
            "Check which entity or event the source records.",
        ), ids[:3]
    return _text(
        "Смысл одной строки пока неясен. Уточни, какой объект или событие фиксирует источник. "
        "Уникальность значений сама по себе этого не доказывает.",
        "The row's meaning is unclear. Check which entity or event the source records. "
        "Unique values alone cannot establish this.",
    ), ids[:3]


def _scan(db, data, fields, job):
    rows = data["rows"]
    names = data["columns"]
    summary, keys, pairs, clues = [], [], [], {}
    # Bound simultaneous DISTINCT tables even for high-cardinality tall CSVs.
    batch = 2 if rows > 100_000 else 8
    for start in range(0, len(names), batch):
        if job is not None:
            job.check()
        indices = range(start, min(start + batch, len(names)))
        # Only internal cN identifiers enter SQL. Blank rules and exact-text
        # comparison are the same as in the read-only question engine.
        columns = [f"CASE WHEN {clean_text(f'c{i}')} <> '' THEN c{i} END AS x{i}" for i in indices]
        stats = [f"count(x{i}), count(DISTINCT x{i})" for i in indices]
        result = db.execute(
            f"SELECT {', '.join(stats)} FROM (SELECT {', '.join(columns)} FROM src)"
        ).fetchone()
        for i, count, distinct in zip(indices, result[::2], result[1::2], strict=True):
            col = f"c{i}"
            semantic, description = _describe(fields[i], names[i])
            card = fields[i].get("card", {})
            clues[col] = set(words(card.get("label") or names[i]))
            summary.append(
                {
                    "columnId": col,
                    "name": names[i],
                    "semantic": semantic,
                    "description": description,
                    "missing": rows - count,
                    "distinct": distinct,
                    "fromCard": bool(card.get("description", "").strip()),
                }
            )
            if rows > 1 and distinct == rows:
                keys.append([col])
    ids = sorted(
        (
            f
            for f in summary
            if f["semantic"] == "identifier" and not f["missing"] and 1 < f["distinct"] < rows
        ),
        key=lambda f: -f["distinct"],
    )
    # Do not concatenate codes: ("ab", "c") and ("a", "bc") are different pairs.
    for left, right in islice(combinations(ids, 2), 3):
        if job is not None:
            job.check()
        a, b = left["columnId"], right["columnId"]
        distinct = db.execute(f"SELECT count(DISTINCT ({a}, {b})) FROM src").fetchone()[0]
        pairs.append({"columns": [a, b], "distinct": distinct})
        if distinct == rows:
            keys.append([a, b])
    if job is not None:
        job.check()
    cells = rows * len(names)
    missing = sum(f["missing"] for f in summary)
    hypothesis, evidence = _interpret(rows, summary, keys, clues)
    return {
        "rows": rows,
        "columns": len(names),
        "missing": missing,
        "filledPct": 100 * (cells - missing) / cells if cells else None,
        "fields": summary,
        "keys": keys,
        "pairs": pairs,
        "hypothesis": hypothesis,
        "evidence": evidence,
    }


def inspect_grain(catalog, data, fields, job=None):
    """Inspect one immutable snapshot using the matching local dictionary."""
    if len(fields) != len(data["columns"]) or any(
        field["columnId"] != f"c{i}" for i, field in enumerate(fields)
    ):
        raise Problem("invalid")
    path = catalog.snapshot(data)
    try:
        with job.database(path) if job is not None else database(Path(":memory:"), path) as db:
            return _scan(db, data, fields, job)
    except duckdb.Error as exc:
        if job is not None:
            job.check()
        raise Problem("storage", 503) from exc
