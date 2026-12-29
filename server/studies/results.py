"""Read-only local computations. Untrusted values are never used as SQL fragments."""

import re
from pathlib import Path

from server.analysis.distributions import LABEL_LENGTH, TOP
from server.core.database import database
from server.core.errors import Problem
from server.projects.import_csv import PAGE_SIZE
from server.quality.formats import WHITESPACE

ALGORITHM = "DAIL study 1.0"


def both(ru, en):
    return {"ru": ru, "en": en}


def schema(data):
    n, w = data["rows"], len(data["columns"])
    return {
        "total": n,
        "fields": w,
        "columnId": None,
        "summary": both(f"Записей — {n}, столбцов — {w}.", f"{n} records and {w} columns."),
        "limitation": both(
            "Заголовок не входит в число записей. Все значения хранятся как текст.",
            "The header is excluded. All cell values are stored as text.",
        ),
    }


def _fields(data):
    return [f"c{i}" for i in range(len(data["columns"]))]


def preview(db, data, step):
    col = step["columnId"]
    if col not in _fields(data):
        raise Problem("invalid")
    # Only aggregate the prospective changes. This operation creates neither a
    # table version nor a token that could be used to apply a transformation.
    changed, empty, merged, groups = db.execute(
        f"""WITH labels AS (SELECT {col} original, trim({col},?) cleaned FROM src),
            totals AS (SELECT cleaned, count(*) FILTER (WHERE original<>cleaned) n,
                       count(DISTINCT original)-1 lost FROM labels GROUP BY cleaned)
            SELECT coalesce(sum(n),0),coalesce(sum(n) FILTER (WHERE cleaned=''),0),
                   coalesce(sum(lost),0),count(*) FILTER (WHERE lost>0) FROM totals""",
        [WHITESPACE],
    ).fetchone()
    return {
        "columnId": col,
        "total": data["rows"],
        "changedRows": changed,
        "changedCells": changed,
        "newEmpty": empty,
        "mergedValues": merged,
        "mergedGroups": groups,
        "summary": both(
            f"После удаления пробелов изменится ячеек — {changed}. Новых пустых полей — {empty}.",
            f"Cells affected by trimming — {changed}. Newly empty fields — {empty}.",
        ),
        "limitation": both(
            f"Разных написаний станет меньше на {merged}. Таблица сохранена без изменений.",
            f"Reduction in distinct spellings — {merged}. The table has not been changed.",
        ),
    }


def _labels(db, data, step, *, evidence=False):
    """Deduplicate raw records first. Trimming changes only the grouping label."""
    fields = _fields(data)
    col = step["columnId"]
    if col not in fields:
        raise Problem("invalid")
    label = f"trim({col},?)" if step["trim"] else col
    values = [WHITESPACE] if step["trim"] else []
    if evidence and not step["deduplicate"]:
        query = f"SELECT rid,{label} AS v FROM src"
    else:
        query = f"""SELECT min(rid) AS rid,{label} AS v,count(*) AS copies
                    FROM src GROUP BY {",".join(fields)}"""
    db.execute("CREATE TEMP TABLE labels AS " + query, values)


def _short(text):
    return text if len(text) <= 100 else text[:100] + "…"


def _describe(data, step, total, categories, missing, repeats):
    field = _short(data["columns"][int(step["columnId"][1:])])
    clauses = []
    if not categories:
        summary = both("Нет непустых значений.", "No non-empty values.")
    else:
        pairs = [f"«{_short(c['value']).replace(' ', '␣')}» — {c['count']}" for c in categories[:2]]
        lead = categories[0]["count"]
        tied = len(categories) > 1 and lead == categories[1]["count"]
        result = ", ".join(pairs)
        summary = both(
            f"{field} · {result}. Всего записей — {total}."
            + (" Первое место делят несколько групп." if tied else ""),
            f"{field} · {result}. Total records — {total}." + (" Tied for first." if tied else ""),
        )
        if len(categories) > 1 and missing and not tied:
            gap = lead - categories[1]["count"]
            if gap <= missing:
                clauses.append(
                    both(
                        "Если все пропуски отнести ко второй группе, "
                        + ("получится ничья." if gap == missing else "лидер изменится."),
                        "Assigning all missing records to the runner-up "
                        + (
                            "would produce a tie." if gap == missing else "would change the leader."
                        ),
                    )
                )
    clauses.insert(0, both(f"Пустых значений — {missing}.", f"Missing values — {missing}."))
    if step["trim"]:
        clauses.append(both("Крайние пробелы не учитывались.", "Outer whitespace was ignored."))
    else:
        clauses.append(both("Пробелы учитывались.", "Whitespace was preserved."))
    if step["deduplicate"]:
        clauses.append(
            both(
                f"Отдельный сценарий. Из расчёта исключено точных повторов — {repeats}.",
                f"Alternative scenario. Exact repeats excluded from the count — {repeats}.",
            )
        )
    elif repeats:
        clauses.append(
            both(
                f"Включены полные повторы сверх первых записей — {repeats}.",
                f"Exact repeats beyond the first record included — {repeats}.",
            )
        )
        matched = next((c for c in categories if c["repeats"]), None)
        if matched:
            label = _short(matched["value"])
            clauses.append(
                both(
                    f"В группе «{label}» таких повторов — {matched['repeats']}.",
                    f"Extra repeats in «{label}» — {matched['repeats']}.",
                )
            )
    if repeats:
        clauses.append(
            both(
                "Совпадение всех полей не доказывает повтор операции.",
                "Matching fields alone cannot establish that an event was duplicated.",
            )
        )
    return summary, {lang: " ".join(c[lang] for c in clauses) for lang in ("ru", "en")}


def counts(db, data, step):
    _labels(db, data, step)
    repeats = data["rows"] - db.execute("SELECT count(*) FROM labels").fetchone()[0]
    weight = "count(*)" if step["deduplicate"] else "sum(copies)"
    total = data["rows"] - (repeats if step["deduplicate"] else 0)
    missing = db.execute(f"SELECT coalesce({weight},0) FROM labels WHERE v=''").fetchone()[0]
    points = db.execute(
        f"""SELECT left(v, ?),n,length(v)>?,repeated FROM (
            SELECT v,{weight} AS n,sum(copies-1) AS repeated FROM labels WHERE v<>''
            GROUP BY v ORDER BY n DESC,v LIMIT {TOP})""",
        [LABEL_LENGTH, LABEL_LENGTH],
    ).fetchall()
    categories = [
        {"bucket": str(i), "value": v, "count": n, "truncated": long, "repeats": extra}
        for i, (v, n, long, extra) in enumerate(points, 1)
    ]
    summary, limitation = _describe(data, step, total, categories, missing, repeats)
    return {
        "columnId": step["columnId"],
        "trim": step["trim"],
        "deduplicate": step["deduplicate"],
        "total": total,
        "excluded": data["rows"] - total,
        "repeats": repeats,
        "missing": missing,
        "categories": categories,
        "other": total - missing - sum(c["count"] for c in categories),
        "summary": summary,
        "limitation": limitation,
    }


def rows(catalog, data, run, bucket, offset, limit=PAGE_SIZE):
    if run["kind"] != "counts" or run["algorithm"] != ALGORITHM:
        raise Problem("invalid")
    result = run["result"]
    valid = {point["bucket"]: point["count"] for point in result["categories"]}
    valid.update(other=result["other"], missing=result["missing"])
    if bucket not in valid:
        raise Problem("invalid")
    with database(Path(":memory:"), catalog.snapshot(data)) as db:
        _labels(db, data, run["params"], evidence=True)
        args = []
        if bucket == "missing":
            condition = "v=''"
        else:
            db.execute(f"""CREATE TEMP TABLE top_values AS SELECT v, count(*) n
                           FROM labels WHERE v<>'' GROUP BY v ORDER BY n DESC,v LIMIT {TOP}""")
            if bucket == "other":
                condition = "v<>'' AND v NOT IN (SELECT v FROM top_values)"
            else:
                condition = "v=(SELECT v FROM top_values ORDER BY n DESC,v LIMIT 1 OFFSET ?)"
                args.append(int(bucket) - 1)
        contents = db.execute(
            f"""SELECT * FROM src JOIN (
                SELECT rid FROM labels WHERE {condition} ORDER BY rid LIMIT ? OFFSET ?
                ) USING (rid) ORDER BY rid""",
            [*args, limit, offset],
        ).fetchall()
    return {
        "total": valid[bucket],
        "offset": offset,
        "rows": [{"id": row[0], "values": row[1:]} for row in contents],
    }


def audit_summary(run, reused, question, db):
    missing = run["missing"]
    exact = next((e for e in run["matches"] if e["mode"] == "exact"), None)
    supplemental = False
    if not exact and re.search(r"дубл|повтор|совпад|duplicate|repeat", question, re.IGNORECASE):
        # A saved profile-only plan must remain intact. Satisfy an explicit
        # duplicates request with its own local aggregation on the same snapshot.
        groups, participants = db.execute(
            f"""SELECT count(*),coalesce(sum(n),0) FROM (
                SELECT count(*) n FROM src GROUP BY {",".join(_fields(run["data"]))}
                HAVING count(*)>1)"""
        ).fetchone()
        exact = {"groups": groups, "participants": participants, "repeats": participants - groups}
        supplemental = True
    complete, cells = missing["complete"], missing["total"]
    total = run["data"]["rows"]
    repeats = exact["repeats"] if exact else None
    ru = f"Полностью заполнено записей — {complete} из {total}. Пропусков в ячейках — {cells}."
    en = f"Complete records — {complete} of {total}. Missing cells — {cells}."
    if exact:
        ru += f" Полных повторов сверх первых записей — {repeats}."
        en += f" Exact repeats beyond the first record — {repeats}."
    outliers = sum(f["count"] for f in run["findings"] if f["code"] == "outlier")
    if re.search(r"аномал|выброс|outlier|anomal", question, re.IGNORECASE):
        applicable = sum((p.get("stats") or {}).get("lower") is not None for p in run["profiles"])
        if applicable:
            ru += f" Проверено числовых столбцов — {applicable}. Ячеек за границами правила — {outliers}."
            en += f"Numeric columns checked — {applicable}. Cells outside the thresholds — {outliers}."
        else:
            ru += " Для проверки выбросов нет подходящих числовых столбцов."
            en += " No numeric column was eligible for outlier detection."
    return {
        "auditId": run["id"],
        "reused": reused,
        "supplementalExact": supplemental,
        "total": total,
        "columnId": None,
        "findings": len(run["findings"]),
        "complete": complete,
        "missing": cells,
        "missingByColumn": [item["missing"] for item in run["profiles"]],
        "repeats": repeats,
        "groups": exact["groups"] if exact else None,
        "participants": exact["participants"] if exact else None,
        "summary": both(ru, en),
        "limitation": both(
            ("Полные совпадения посчитаны отдельно. " if supplemental else "")
            + ("Проверка полных совпадений отключена. " if not exact else "")
            + "Учитываются правила этой проверки. Найденные отклонения требуют оценки.",
            ("Exact matches counted separately. " if supplemental else "")
            + ("Exact matching is turned off. " if not exact else "")
            + "The audit uses its own rules. Findings need review.",
        ),
    }


def protocol(data, question, run, lang):
    """Indent user text as literal Markdown. Never render CSV cells as instructions."""

    def t(ru, en):
        return ru if lang == "ru" else en

    def literal(text):
        return "\n".join("    " + x for x in str(text).splitlines())

    r = run["result"]
    parts = [
        "# " + t("Протокол этапа", "Step protocol"),
        t("Вопрос", "Question"),
        literal(question),
        t("Источник", "Source"),
        literal(data["name"] + " · " + data["version"]),
        t("Время UTC", "Time UTC") + " · " + run["time"],
        t("Редакция", "Revision") + f" · {run['revision']}",
        t("Запуск", "Run") + " · " + run["id"],
        t("Исполнитель", "Executor") + " · DAIL · " + run["algorithm"],
        t("Операция", "Operation") + " · " + run["kind"],
    ]
    if r["columnId"]:
        parts += [
            t("Столбец", "Column"),
            literal(data["columns"][int(r["columnId"][1:])] + " · " + r["columnId"]),
        ]
    if run["kind"] == "counts":
        parts += [
            t("Пробелы по краям", "Outer whitespace")
            + " · "
            + (
                t("удалены в расчёте", "trimmed in calculation")
                if r["trim"]
                else t("учтены", "retained")
            ),
            t("Повторы", "Repeats")
            + " · "
            + (
                t(
                    "исключены полные повторы после первой записи до обработки пробелов",
                    "kept the first exact match before trimming",
                )
                if r["deduplicate"]
                else t("включены", "included")
            ),
            t("Знаменатель", "Denominator") + f" · {r['total']}",
        ]
        for item in r["categories"]:
            parts.append(literal(f"{item['bucket']} · {item['value']} · {item['count']}"))
        parts += [
            t("Пустые поля", "Empty values") + f" · {r['missing']}",
            t("Остальные", "Other") + f" · {r['other']}",
        ]
    if run["kind"] == "audit":
        parts += [
            t("Аудит", "Audit") + " · " + run["auditAlgorithm"] + " · " + r["auditId"],
            t("Использован прежний запуск", "Reused an existing run")
            if r["reused"]
            else t("Запущена проверка", "Started an audit"),
            t("Число пропусков по столбцам", "Missing values by column"),
        ]
        for i, count in enumerate(r["missingByColumn"]):
            parts.append(literal(f"{data['columns'][i]} · {count} / {r['total']}"))
        if r["groups"] is not None:
            parts.append(
                t("Полные совпадения, группы и участники", "Exact matches, groups and participants")
                + f" · {r['groups']} / {r['participants']}"
            )
    parts += [
        "## " + t("Результат", "Result"),
        literal(r["summary"][lang]),
        "## " + t("Ограничения", "Limitations"),
        literal(r["limitation"][lang]),
        t("Таблица не изменялась.", "The source table was not changed."),
    ]
    return "\n\n".join(parts) + "\n"
