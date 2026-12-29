"""Rule checks, findings, decisions and limits of interpretation."""

from collections import Counter

from server.core.privacy import safe
from server.quality.evidence import sample_ids

from .document import AuditDocument


def rules(doc: AuditDocument) -> None:
    t = doc.t
    if "rules" not in doc.settings["steps"]:
        doc.text(t("Шаг пропущен.", "This step was skipped."))
        return
    results = {r["id"]: r for r in doc.run["rules"]}
    lines = []
    for r in doc.settings["rules"]:
        result = results.get(r["id"])
        name = doc.label("rule") + " " + doc.rule_id[r["id"]]
        spec = doc.label(r["kind"])
        if not doc.public and r["column"] not in doc.sensitive:
            name += " · " + safe(r["name"])
            if r["kind"] in ("max", "min", "range", "length"):
                if r.get("low") is not None:
                    spec += (" > " if r["exclusive"] else " ≥ ") + doc.number(r["low"])
                if r.get("high") is not None:
                    spec += (" < " if r["exclusive"] else " ≤ ") + doc.number(r["high"])
            elif r["kind"] == "allowed":
                spec += " · " + (
                    ", ".join(map(safe, r["values"])) if doc.raw else str(len(r["values"]))
                )
            elif r.get("expected"):
                spec += " · " + safe(r["expected"])
        if not r["enabled"]:
            checked, count = t("Выключено", "Disabled"), "—"
        elif not result:
            checked, count = t("Не проверено", "Not checked"), "—"
        else:
            checked, count = (
                doc.count(result["checked"]),
                doc.count(result["count"], result["checked"]),
            )
        lines.append(
            [
                name,
                doc.names[r["column"]],
                spec,
                doc.label(r["severity"]),
                doc.label("fail" if r["kind"] == "required" else r["missing"]),
                checked,
                count,
            ]
        )
    doc.table(
        [
            doc.label("rule"),
            doc.field,
            t("Условие", "Condition"),
            t("Уровень", "Severity"),
            doc.label("missing"),
            t("Проверено", "Checked"),
            t("Нарушений", "Violations"),
        ],
        lines,
    )


def _finding_name(doc: AuditDocument, finding: dict) -> str:
    name = doc.label(finding["code"])
    if finding.get("ruleId") in doc.rule_id:
        name += " " + doc.rule_id[finding["ruleId"]]
    return name


def issues(doc: AuditDocument) -> None:
    t = doc.t
    headers = [
        "№",
        t("Проверка", "Check"),
        doc.field,
        t("Уровень", "Severity"),
        t("Статус", "Status"),
        t("Число / всего", "Count / total"),
        doc.share,
    ]
    if not doc.public:
        headers.append(t("Примеры номеров записей", "Sample record numbers"))
    lines = []
    samples = 0
    for f in doc.findings:
        name = _finding_name(doc, f)
        n, base = f["count"], f["total"]
        header = f["code"] == "header"
        row = [
            doc.ids[f["id"]],
            name,
            doc.names_for(f["columns"]),
            doc.label(f["severity"]),
            doc.label(f.get("status", "review")),
            "—" if header else f"{doc.count(n, base)} / {doc.count(base)}",
            "—" if header else doc.ratio(n, base),
        ]
        if not doc.public:
            examples = []
            if not header and n and samples < 12:
                examples = sample_ids(doc.db, doc.run, f, 5)
                samples += 1
            row.append(", ".join(map(str, examples)) or "—")
        lines.append(row)
    doc.table(headers, lines)
    doc.text(
        t(
            "Номер находки относится к этому отчёту. Одна запись может участвовать в нескольких проверках. Замечания к заголовкам относятся к столбцу целиком.",
            "Finding numbers belong to this report. Records can be flagged more than once. Header warnings apply to the column itself.",
        )
    )
    if not doc.public:
        doc.text(
            t(
                "До пяти исходных номеров для первых 12 находок с записями. Все записи доступны в DAIL.",
                "Up to five original record numbers for the first 12 row findings. Open DAIL to inspect every row.",
            )
        )


def decisions(doc: AuditDocument) -> None:
    t = doc.t
    if doc.public:
        counts = Counter(f.get("status", "review") for f in doc.findings)
        doc.table(
            [t("Статус", "Status"), t("Находок", "Findings")],
            [(doc.label(k), v) for k, v in counts.items()],
        )
    else:
        comments = doc.comments
        headers = [t("Находка", "Finding"), t("Время UTC", "UTC time"), t("Статус", "Status")]
        if comments:
            headers.extend([t("Решение", "Reason"), t("Комментарий", "Comment")])
        rows = []
        for item in doc.run["decisions"]:
            row = [
                doc.ids.get(item["findingId"], "—"),
                item["time"],
                doc.label(item["status"]),
            ]
            if comments:
                row.extend([safe(item[k]) if item.get(k) else "—" for k in ("reason", "comment")])
            rows.append(row)
        doc.table(headers, rows)
    doc.text(
        t(
            "Статус отражает решение аналитика. Он не меняет исходные данные и число находок.",
            "Review status records the analyst’s decision. Original data and finding counts stay unchanged.",
        )
    )
    if comparison := doc.run.get("recheck"):
        _recheck(doc, comparison)


def _recheck(doc: AuditDocument, comparison: dict) -> None:
    t = doc.t
    previous = f"V{comparison['versionId']}"
    doc.text(
        t("Повторная проверка", "Recheck") + f" · {previous} → {doc.data['version']}",
        True,
    )
    gone = comparison["cleared"]
    confirmed = sum(f["status"] == "resolved" for f in gone)
    doc.table(
        [
            t("Больше не обнаружено", "No longer detected"),
            doc.label("resolved"),
            t("Не удалось проверить", "Unverified"),
        ],
        [
            [
                doc.count(len(gone)),
                doc.count(confirmed, len(gone)),
                doc.count(len(comparison["unverified"])),
            ]
        ],
    )
    doc.text(
        t(
            "«Исправлено» подтверждает аналитик после проверки по прежним правилам. Сокращение числа проверенных записей или пропуск проверки не подтверждает исправление.",
            "Resolved requires analyst confirmation after a recheck with the same rules. Skipping a check or checking fewer records cannot confirm a fix.",
        )
    )
    if doc.public:
        return
    doc.text(
        t("Исходный запуск", "Source run") + f" · {comparison['time']} · {comparison['id'][:8]}"
    )

    def display(f):
        name = _finding_name(doc, f)
        return name + " · " + doc.names_for(f["columns"])

    headers = [t("Проверка", "Check"), previous, t("Статус", "Status")]
    rows = []
    for f in gone + comparison["unverified"]:
        value = (
            t("Заголовок", "Header") if f["code"] == "header" else f"{f['count']} / {f['total']}"
        )
        status = (
            doc.label(f["status"]) if "status" in f else t("Не удалось проверить", "Unverified")
        )
        rows.append([display(f), value, status])
    if rows:
        doc.table(headers, rows)
    if comparison["decisions"]:
        names = {f["id"]: display(f) for f in gone}
        headers = [t("Проверка", "Check"), t("Время UTC", "UTC time"), t("Решение", "Decision")]
        comments = doc.comments
        if comments:
            headers.extend([t("Обоснование", "Reason"), t("Комментарий", "Comment")])
        rows = []
        for event in comparison["decisions"]:
            row = [names[event["findingId"]], event["time"], doc.label(event["status"])]
            if comments:
                row.extend([safe(event[k]) if event.get(k) else "—" for k in ("reason", "comment")])
            rows.append(row)
        doc.table(headers, rows)


def guidance(doc: AuditDocument) -> None:
    t = doc.t
    codes = {
        f["code"] for f in doc.findings if f.get("status", "review") not in ("accepted", "resolved")
    }
    if "rule" in codes:
        doc.text(
            t(
                "Сначала проверьте нарушения обязательных правил и уточните их условия с владельцем данных.",
                "Start with mandatory rule failures and confirm the constraints with the data owner.",
            )
        )
    if {"exact", "normalized", "key", "conflict"} & codes:
        doc.text(
            t(
                "Сверьте ключ операции до исключения совпадений. Разные операции могут выглядеть одинаково.",
                "Verify the transaction key before excluding matches. Different events may look identical.",
            )
        )
    if {
        "missing",
        "highMissing",
        "emptyColumn",
        "emptyRows",
        "space",
        "token",
        "service",
    } & codes:
        doc.text(
            t(
                "Сверьте обозначения пропусков и уточните, какие группы хуже представлены.",
                "Review missing markers and check which groups may be underrepresented.",
            )
        )
    if {"ambiguous", "invalid", "mixed", "mixedFormat", "leading", "header"} & codes:
        doc.text(
            t(
                "Уточните регион, написание имён и роль идентификаторов. Сохраните значимые начальные нули.",
                "Check regional conventions, column names and identifiers. Keep meaningful leading zeros.",
            )
        )
    if {"outlier", "rare", "dominant", "negative", "zero"} & codes:
        doc.text(
            t(
                "Сверьте единицы измерения и редкие наблюдения с первоисточником.",
                "Check units and unusual observations against the source.",
            )
        )
    if {"units", "precision", "timezone"} & codes:
        doc.text(
            t(
                "Перед расчётом проверьте точность чисел, часовые пояса и совместимость единиц. Некоторые показатели могут быть недоступны.",
                "Check numeric precision, time zones and unit compatibility. Some estimates may be unavailable.",
            )
        )
    doc.text(
        t(
            "Проверки описывают эту версию файла. Пригодность данных зависит от вопроса исследования. Отсутствие нарушений выбранных правил не гарантирует точность источника.",
            "Checks describe this file version. Suitability depends on the research question. Passing every selected check cannot guarantee source accuracy.",
        )
    )
