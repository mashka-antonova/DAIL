"""Execution history, saved policies and the opt-in personal appendix."""

from server.core.errors import Problem
from server.core.privacy import safe

from .document import AuditDocument

MAX_CATEGORIES = 5000


def execution_log(doc: AuditDocument) -> None:
    _steps(doc)
    _thresholds(doc)
    _missing_policies(doc)
    _statistics_method(doc)


def _steps(doc: AuditDocument) -> None:
    t = doc.t
    settings = doc.settings
    version = doc.data["version"]
    doc.text(
        t(
            f"Локальный расчёт по версии {version}. Фильтры просмотра не применялись. Обращений к модели не было.",
            f"Local computation on {version}. View filters were ignored. No model was contacted.",
        )
    )
    doc.text(
        f"{safe(doc.run['algorithm'])} · "
        + t("План ", "Plan ")
        + str(doc.run["revision"])
        + " · "
        + str(doc.run["durationMs"])
        + t(" мс", " ms")
    )
    doc.text(t("Шаги плана · ", "Plan steps · ") + " → ".join(map(doc.label, settings["steps"])))
    calls = ["profile", "missing_matrix"]
    for step in settings["steps"]:
        if step in ("profile", "rules"):
            continue
        required = {"normalized": "exact", "conflict": "key"}.get(step)
        for name in (required, step):
            if name and f"match({name})" not in calls:
                calls.append(f"match({name})")
    if doc.run.get("recheck"):
        calls.append("recheck.compare")
    doc.text(t("Выполненные функции · ", "Executed functions · ") + " → ".join(calls))
    if "rules" in settings["steps"]:
        n = sum(r["enabled"] for r in doc.run["rules"])
        doc.text(
            t(
                f"Пользовательских правил при профилировании — {n}.",
                f"Custom rules evaluated during profiling — {n}.",
            )
        )
    skipped = [
        k for k in ("exact", "normalized", "key", "conflict", "rules") if k not in settings["steps"]
    ]
    if skipped:
        doc.text(t("Вне плана · ", "Outside plan · ") + ", ".join(map(doc.label, skipped)))
    if "normalized" in settings["steps"]:
        methods = {
            "unicode": "Unicode NFC",
            "invisible": t(
                "удаление управляющих и форматирующих символов",
                "remove control and formatting characters",
            ),
            "spaces": t("объединение пробелов", "collapse whitespace"),
            "trim": t("удаление крайних пробелов", "trim outer spaces"),
            "case": t("нижний регистр", "lowercase"),
            "missing": t("единые пропуски", "unify missing values"),
        }
        doc.text(
            t("Нормализация · ", "Normalisation · ")
            + ", ".join(v for k, v in methods.items() if k in settings["normalize"])
        )
    if set(settings["steps"]) & {"key", "conflict"}:
        doc.text(t("Ключ · ", "Key · ") + doc.names_for(settings["keys"]))
    if "conflict" in settings["steps"]:
        doc.text(
            t("Постоянные поля · ", "Constant fields · ") + doc.names_for(settings["constant"])
        )


def _thresholds(doc: AuditDocument) -> None:
    t = doc.t
    limits = doc.settings["thresholds"]
    doc.text(
        t("Пороги · ", "Thresholds · ")
        + " · ".join(
            [
                doc.label("rare") + " < " + doc.number(limits["rare"]) + " %",
                doc.label("dominant") + " > " + doc.number(limits["dominant"]) + " %",
                doc.label("highMissing") + " > " + doc.number(limits["missing"]) + " %",
                doc.label("short") + " < " + str(limits["short"]),
                doc.label("long") + " > " + str(limits["long"]),
            ]
        )
    )


def _missing_policies(doc: AuditDocument) -> None:
    t = doc.t
    settings = doc.settings
    policies = [(t("По умолчанию", "Default"), settings["global"])]
    policies.extend((doc.names[int(i)], p) for i, p in settings["overrides"].items())
    records = []
    for name, policy in policies:
        markers = ", ".join(map(doc.label, policy["include"])) or "—"
        words = [policy["tokens"], policy["services"]]
        lists = [", ".join(map(safe, w)) if doc.raw else str(len(w)) for w in words]
        records.append(
            [
                name,
                markers,
                policy["region"],
                doc.label(policy["role"]) if policy["role"] != "auto" else "auto",
                t("Да", "Yes") if policy["caseSensitive"] else t("Нет", "No"),
                *lists,
            ]
        )
    doc.table(
        [
            doc.field,
            t("Включено в пропуски", "Counted as missing"),
            t("Регион", "Region"),
            t("Роль", "Role"),
            t("Учитывать регистр", "Case sensitive"),
            t("Маркеры", "Markers"),
            t("Служебные", "Sentinels"),
        ],
        records,
    )
    if not doc.raw:
        doc.text(
            t(
                "Показаны размеры словарей. Для воспроизведения используйте сохранённый план в DAIL.",
                "Dictionary sizes are shown. Use the saved DAIL plan to reproduce this run.",
            )
        )


def _statistics_method(doc: AuditDocument) -> None:
    t = doc.t
    limits = doc.settings["thresholds"]
    k = doc.number(limits["iqr"])
    doc.text(
        t(
            "Дисперсия генеральная с делением на N. Квантили интерполированы линейно между соседями на позиции (N − 1) × p. При нескольких модах выбирается наименьшая. Значения, не распознанные как числа, и выбранные пропуски исключены из числовой статистики.",
            "Population variance divides by N. Quantiles interpolate linearly at (N − 1) × p. Modal ties use the smallest value. Unparsed and missing observations are excluded from numeric statistics.",
        )
    )
    doc.text(
        f"IQR = Q3 − Q1 · x < Q1 − {k} × IQR · x > Q3 + {k} × IQR. "
        + t(
            "При N < 4 или IQR = 0 границы не определяются. За пределами границ отмечаются возможные выбросы.",
            "Fences are not estimated for N < 4 or IQR = 0. Points beyond them are potential outliers.",
        )
    )


def samples(doc: AuditDocument) -> None:
    t = doc.t
    doc.text(
        t(
            "Скрытые фрагменты обозначены •••. Длинные значения сокращены до 240 символов. Формулы показаны как текст.",
            "••• marks redactions. Long values are truncated to 240 characters. Formulas are shown as text.",
        )
    )
    doc.table(
        [doc.field, t("Примеры", "Examples")],
        [
            [doc.names[i], " · ".join(map(safe, p["examples"][:5])) or "—"]
            for i, p in enumerate(doc.profiles)
            if i not in doc.sensitive
        ],
    )
    if doc.options.records:
        ids = sorted(set(doc.options.records))
        marks = ",".join("?" for _ in ids)
        cols = [i for i in range(len(doc.columns)) if i not in doc.sensitive]
        select = ",".join(["rid", *(f"c{i}" for i in cols)])
        records = doc.db.execute(
            f"SELECT {select} FROM src WHERE rid IN ({marks}) ORDER BY rid", ids
        ).fetchall()
        doc.text(t("Выбранные записи", "Selected records"), True)
        doc.table(
            ["№", *(doc.names[i] for i in cols)],
            [[row[0], *map(safe, row[1:])] for row in records],
        )
    col = doc.options.distribution
    if col is not None:
        rows = doc.db.execute(
            f"SELECT v,n FROM p{col} WHERE NOT missing ORDER BY n DESC, v LIMIT {MAX_CATEGORIES + 1}"
        ).fetchall()
        if len(rows) > MAX_CATEGORIES:
            raise Problem("invalid")
        doc.text(
            doc.names[col] + t(" · Все заполненные значения", " · All non-missing values"),
            True,
        )
        doc.table(
            [t("Значение", "Value"), doc.records, doc.share],
            [(safe(v), n, doc.ratio(n, doc.profiles[col]["filled"])) for v, n in rows],
        )
