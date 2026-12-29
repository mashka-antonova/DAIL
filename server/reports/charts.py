"""Profile charts and their matching source tables."""

from collections import Counter
from html import escape

from server.core.privacy import safe

from .document import AuditDocument


def distributions(doc: AuditDocument) -> None:
    t = doc.t
    doc.bars(
        t("Доля пропусков от всех записей", "Missing share of all records"),
        [(doc.names[i], p["missing"]) for i, p in enumerate(doc.profiles)],
        doc.rows,
    )
    doc.bars(
        t("Типы столбцов", "Column types"),
        [(doc.label(k), n) for k, n in Counter(p["type"] for p in doc.profiles).items()],
        len(doc.profiles),
    )
    doc.bars(
        t("Число пропусков на запись", "Missing cells per record"),
        [(str(i), n) for i, n in enumerate(doc.run["missing"]["distribution"]) if n],
        doc.rows,
    )
    _heatmap(doc)
    for i, p in enumerate(doc.profiles):
        if i in doc.sensitive:
            continue
        if p["role"] == "category" and p["top"]:
            top = [
                (
                    safe(item["value"]) if doc.raw else t("Категория ", "Category ") + str(j + 1),
                    item["count"],
                )
                for j, item in enumerate(p["top"])
            ]
            doc.bars(
                doc.names[i]
                + t(
                    " · Частые категории среди заполненных",
                    " · Top categories among filled cells",
                ),
                top,
                p["filled"],
            )
        s = p.get("stats")
        if s and s["bins"] and not doc.public:
            doc.bars(
                doc.names[i]
                + t(
                    " · Гистограмма · правая граница входит только в последний интервал",
                    " · Histogram · only the last bin includes its upper edge",
                ),
                [
                    (doc.number(b["low"]) + " … " + doc.number(b["high"]), b["count"])
                    for b in s["bins"]
                ],
                s["n"],
            )
            _boxplot(doc, i, s)


def _heatmap(doc: AuditDocument) -> None:
    indices = [
        i
        for i, p in enumerate(doc.profiles)
        if p["missing"] and not doc.suppressed(p["missing"], doc.rows)
    ]
    if len(indices) < 2:
        return
    indices.sort(key=lambda i: doc.profiles[i]["missing"], reverse=True)
    doc.text(
        doc.t("Совместные пропуски · количество записей", "Joint missingness · record counts"),
        True,
    )
    if len(indices) > 12:
        doc.text(
            doc.t(
                "Показано 12 полей с наибольшим числом пропусков.",
                "Showing the 12 fields with the most missing values.",
            )
        )
    indices = indices[:12]
    heat = doc.run["missing"]["heat"]
    headings = [doc.field, *[doc.names[i] for i in indices]]
    if not doc.html:
        doc.table(
            headings,
            [[doc.names[i], *[doc.count(heat[i][j], doc.rows) for j in indices]] for i in indices],
        )
        return
    cells = [
        '<div tabindex="0"><table><thead><tr>',
        *[f'<th scope="col">{escape(h)}</th>' for h in headings],
        "</tr></thead><tbody>",
    ]
    for i in indices:
        cells.append(f"<tr><td>{escape(doc.names[i])}</td>")
        for j in indices:
            n = heat[i][j]
            count = doc.count(n, doc.rows)
            pct = 0 if doc.suppressed(n, doc.rows) else n / doc.rows * 48
            label = escape(f"{doc.names[i]} × {doc.names[j]} · {count} / {doc.rows}")
            cells.append(
                f'<td title="{label}" style="background:color-mix(in srgb,var(--axis) {pct:.3f}%,transparent)">{count}</td>'
            )
        cells.append("</tr>")
    doc.append_block("".join(cells) + "</tbody></table></div>")


def _boxplot(doc: AuditDocument, index: int, stats: dict) -> None:
    low = stats.get("whiskerMin")
    high = stats.get("whiskerMax")
    if low is None or high is None:
        return
    keys = ("whiskerMin", "q1", "median", "q3", "whiskerMax")
    labels = [
        doc.t("Левый ус", "Lower whisker"),
        "Q1",
        doc.t("Медиана", "Median"),
        "Q3",
        doc.t("Правый ус", "Upper whisker"),
    ]
    doc.text(doc.names[index] + doc.t(" · Ящик с усами", " · Box plot"), True)
    if doc.html and stats["max"] > stats["min"]:
        positions = [100 * ((stats[k] - stats["min"]) / stats["range"]) for k in keys]
        start, q1, middle, q3, end = positions
        tip = escape(
            " · ".join(f"{h} {doc.number(stats[k])}" for h, k in zip(labels, keys, strict=True))
        )
        doc.append_block(
            f'<span class="plot" role="img" aria-label="{tip}" title="{tip}">'
            f'<i style="left:{start}%;width:{end - start}%"></i>'
            f'<em style="left:{q1}%;width:{q3 - q1}%"></em><b style="left:{middle}%"></b></span>'
            f'<span class="axis"><span>{doc.number(stats["min"])}</span><span>{doc.number(stats["max"])}</span></span>'
        )
    doc.table(labels, [[doc.number(stats[k]) for k in keys]])
