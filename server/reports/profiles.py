"""Summary, column profiles and distribution statistics for the saved version."""

from collections import Counter

from server.core.privacy import safe

from .document import AuditDocument

_INTERNAL_METRICS = (
    "min",
    "max",
    "range",
    "mean",
    "median",
    "mode",
    "variance",
    "std",
    "q1",
    "q3",
    "iqr",
    "p1",
    "p5",
    "p95",
    "p99",
    "lower",
    "upper",
)


def overview(doc: AuditDocument) -> None:
    t = doc.t
    total = doc.rows * len(doc.columns)
    missed = doc.run["missing"]["total"]
    counts = Counter(f["severity"] for f in doc.findings)
    if doc.comments and doc.settings.get("question"):
        doc.text(safe(doc.settings["question"]))
    doc.text(
        t(
            "Проверены все записи текущей версии независимо от страницы просмотра. Исходная таблица сохранена.",
            "The audit covered every record across all pages. The original version is unchanged.",
        )
    )
    doc.table(
        [
            t("Записей", "Records"),
            t("Полей", "Fields"),
            t("Ячеек", "Cells"),
            t("Заполнено", "Filled"),
            doc.share,
            t("Пропущено", "Missing"),
            doc.share,
        ],
        [
            [
                doc.rows,
                len(doc.columns),
                total,
                doc.count(total - missed, total),
                doc.ratio(total - missed, total),
                doc.count(missed, total),
                doc.ratio(missed, total),
            ]
        ],
    )
    doc.table(
        [
            t("Находки", "Findings"),
            *[doc.label(k) for k in ("error", "warning", "observation")],
        ],
        [[len(doc.findings), counts["error"], counts["warning"], counts["observation"]]],
    )
    pending = sum(f.get("status", "review") in {"review", "deferred"} for f in doc.findings)
    accepted = sum(f.get("status") == "accepted" for f in doc.findings)
    doc.text(
        t(
            f"Ожидают рассмотрения или отложены — {pending}. Допустимыми признаны {accepted}.",
            f"Awaiting review or deferred — {pending}. Accepted — {accepted}.",
        )
    )
    if not doc.public:
        doc.text(
            (t("Исходный CSV · ", "Source CSV · ") if doc.data.get("parentId") else "")
            + f"{doc.data['bytes']} {t('байт', 'bytes')} · {doc.data['encoding']} · "
            + t("разделитель ", "delimiter ")
            + repr(doc.data["delimiter"])
        )


def columns(doc: AuditDocument) -> None:
    t = doc.t
    doc.text(
        t(
            "Уникальность равна числу разных значений, делённому на число заполненных ячеек. Прочерк означает, что показатель не определён.",
            "Uniqueness is distinct values divided by filled cells. A dash denotes an undefined metric.",
        )
    )
    doc.table(
        [
            doc.field,
            doc.label("type"),
            t("Роль", "Role"),
            t("Заполнено", "Filled"),
            t("Разных", "Distinct"),
            t("Встречаются один раз", "Singletons"),
            t("Уникальность", "Uniqueness"),
            t("Длина мин. / сред. / макс.", "Length min / mean / max"),
        ],
        [
            (
                doc.names[i],
                doc.label(p["type"]),
                doc.label(p["role"]),
                doc.count(p["filled"], doc.rows),
                doc.count(p["distinct"], p["filled"]),
                doc.count(p["singletons"], p["filled"]),
                doc.ratio(p["distinct"], p["filled"]),
                "—"
                if doc.public and p["filled"] < 5
                else " / ".join(doc.number(p[k]) for k in ("minLength", "meanLength", "maxLength")),
            )
            for i, p in enumerate(doc.profiles)
        ],
    )


def missing(doc: AuditDocument) -> None:
    t = doc.t
    m = doc.run["missing"]
    doc.table(
        [
            t("Пустые записи", "Empty rows"),
            t("Без пропусков", "Complete rows"),
            t("Есть пропуск", "Incomplete rows"),
            t("Пустые столбцы", "Empty columns"),
        ],
        [
            [
                doc.count(m["emptyRows"], doc.rows),
                doc.count(m["complete"], doc.rows),
                doc.count(doc.rows - m["complete"], doc.rows),
                sum(p["filled"] == 0 for p in doc.profiles) if doc.rows else "—",
            ]
        ],
    )
    kinds = ["empty", "space", "token", "service", "missing"]
    doc.table(
        [doc.field, *map(doc.label, kinds), doc.share],
        [
            (
                doc.names[i],
                *[doc.count(p[k], doc.rows) for k in kinds],
                doc.ratio(p["missing"], doc.rows),
            )
            for i, p in enumerate(doc.profiles)
        ],
    )
    if m["patterns"]:
        doc.text(t("Частые сочетания пропусков", "Frequent missing patterns"), True)
        doc.table(
            [t("Столбцы", "Columns"), doc.records, doc.share],
            [
                (
                    doc.names_for(a["columns"]),
                    doc.count(a["count"]),
                    doc.ratio(a["count"], doc.rows),
                )
                for a in m["patterns"][:10]
                if not doc.suppressed(a["count"], doc.rows)
            ],
        )


def matches(doc: AuditDocument) -> None:
    t = doc.t
    doc.text(
        t(
            "Полные совпадения учитывают все исходные поля без номера записи. В группе из трёх записей два повтора. Доля участников рассчитана от числа записей, участвовавших в проверке.",
            "Exact matches compare all original fields except the record number. Three matching records give two repeats. Participant share uses all eligible records.",
        )
    )
    doc.table(
        [
            t("Метод", "Method"),
            t("Поля", "Fields"),
            t("Групп", "Groups"),
            t("Участников", "Participants"),
            t("Повторов", "Repeats"),
            t("Исключено", "Excluded"),
            doc.share,
        ],
        [
            (
                doc.label(m["mode"]),
                doc.names_for(m["columns"]),
                doc.count(m["groups"]),
                doc.count(m["participants"], doc.rows - m["excluded"]),
                doc.count(m["repeats"]),
                doc.count(m["excluded"], doc.rows),
                doc.ratio(m["participants"], doc.rows - m["excluded"]),
            )
            for m in doc.run["matches"]
        ],
    )
    doc.text(
        t(
            "Совпадение не доказывает ошибку. Удалено записей — 0.",
            "A match alone cannot establish an error. Records removed — 0.",
        )
    )
    for item in doc.run["matches"]:
        if item["mode"] == "normalized":
            doc.text(
                t(
                    "Дополнительные повторы после нормализации · ",
                    "Additional repeats after normalisation · ",
                )
                + doc.count(item["extra"])
            )


def formats(doc: AuditDocument) -> None:
    t = doc.t
    records = []
    doc.text(
        t("Стиль для предпросмотра имён · ", "Naming preview style · ")
        + doc.settings["style"]
        + t(". Заголовки сохранены без изменений.", ". Original headers remain unchanged.")
    )
    for i, p in enumerate(doc.profiles):
        # Format masks can themselves resemble example cell contents.
        details = (
            [str(len(p["formats"]))]
            if doc.public
            else [
                f"{safe(f['name'])} × {f['count']} ({doc.ratio(f['count'], p['filled'])})"
                for f in p["formats"]
            ]
        )
        records.append(
            [
                doc.names[i],
                ", ".join(doc.label(k) for k in p["headerIssues"]) or "—",
                *([] if doc.public else ["—" if i in doc.sensitive else safe(p["suggested"])]),
                doc.label(p["type"]),
                doc.count(p["matched"], p["filled"]),
                doc.ratio(p["matched"], p["filled"]),
                " · ".join(details) or "—",
            ]
        )
    doc.table(
        [
            doc.field,
            t("Заголовок", "Header"),
            *([] if doc.public else [t("Вариант названия", "Suggested name")]),
            doc.label("type"),
            t("Распознано", "Matched"),
            doc.share,
            t("Число форматов", "Format count") if doc.public else t("Форматы", "Formats"),
        ],
        records,
    )
    doc.text(
        t(
            "Доли форматов даны от заполненных ячеек столбца. Типы — гипотезы.",
            "Format shares use filled cells in each column. Types are estimates.",
        )
    )


def statistics(doc: AuditDocument) -> None:
    t = doc.t
    numeric = [
        (i, p["stats"])
        for i, p in enumerate(doc.profiles)
        if p.get("stats") and i not in doc.sensitive
    ]
    temporal = [
        (i, p["time"])
        for i, p in enumerate(doc.profiles)
        if p.get("time") and i not in doc.sensitive
    ]
    if doc.public:
        doc.text(
            t(
                "Для внешней передачи исключены границы диапазонов и значения наблюдений. Средние и отклонения приведены для групп от пяти наблюдений с пятью и более разными значениями.",
                "External reports omit endpoints and observed values. Means and deviations are shown for at least five observations and five distinct values.",
            )
        )
        numeric = [
            (i, stats)
            for i, stats in numeric
            if stats["n"] >= 5 and doc.profiles[i]["distinct"] >= 5 and stats["min"] != stats["max"]
        ]
    if numeric or not temporal or doc.public:
        _numeric_statistics(doc, numeric)
    if temporal and not doc.public:
        doc.table(
            [doc.field, "Min", "Max", t("Диапазон", "Span")],
            [[doc.names[i], *[safe(s[k]) for k in ("min", "max", "span")]] for i, s in temporal],
        )


def _numeric_statistics(doc: AuditDocument, numeric: list[tuple[int, dict]]) -> None:
    t = doc.t
    fields = ("mean", "std") if doc.public else _INTERNAL_METRICS
    labels = {
        "mean": t("Среднее", "Mean"),
        "std": t("Ст. отклонение", "Std. deviation"),
        "min": "Min",
        "max": "Max",
        "range": t("Размах", "Range"),
        "median": t("Медиана", "Median"),
        "mode": t("Мода", "Mode"),
        "variance": t("Дисперсия", "Variance"),
        "lower": t("Нижняя граница", "Lower fence"),
        "upper": t("Верхняя граница", "Upper fence"),
    }
    doc.table(
        [
            doc.field,
            "N",
            *[labels.get(k, k.upper()) for k in fields],
            doc.label("zero"),
            doc.label("negative"),
            doc.label("outlier"),
            doc.share,
        ],
        [
            (
                doc.names[i],
                s["n"],
                *[doc.number(s.get(k)) for k in fields],
                doc.count(s["zero"], s["n"]),
                doc.count(s["negative"], s["n"]),
                doc.count(s["outliers"], s["n"]) if s["lower"] is not None else "—",
                doc.ratio(s["outliers"], s["n"]) if s["lower"] is not None else "—",
            )
            for i, s in numeric
        ],
    )
    doc.text(
        t(
            "N — распознанные числовые наблюдения. Доля выбросов рассчитана от N.",
            "N counts recognised numeric observations. Outlier shares use N.",
        )
    )
