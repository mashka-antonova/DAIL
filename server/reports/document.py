"""Writers shared by the HTML and Markdown versions of an audit."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, field
from html import escape
from typing import TYPE_CHECKING

from server.core.privacy import private, safe

from .labels import LABELS

if TYPE_CHECKING:
    from duckdb import DuckDBPyConnection

    from .builder import Export


_MARKDOWN = re.compile(r"([\\|*_\[\]{}~\x60])")


def markdown(value: object) -> str:
    """Escape inline data without turning it into raw tags or Markdown syntax."""
    text = escape(str(value), quote=False)
    return _MARKDOWN.sub(r"\\\1", text) if _MARKDOWN.search(text) else text


STYLE = """
:root{color-scheme:light dark;--paper:light-dark(#f8f2e8,#271f1c);--card:light-dark(#fffcf6,#342a26);
--ink:light-dark(#322320,#fff2df);--muted:light-dark(#77675e,#c6b6aa);
--line:light-dark(#dfd5c9,#57483f);--accent:light-dark(#7343bd,#c3a2ff);
--haze:light-dark(#efe5ff,#493a50);--axis:light-dark(#c4a4ff,#9765ce);--sun:#ff9454}
:root[data-theme=light]{color-scheme:light}
:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.55 'Segoe UI',sans-serif;
font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
main{width:min(1120px,93%);margin:2rem auto 6rem}
header{padding:clamp(20px,4vw,48px);background:#34251f;color:#fff4e8;position:relative;
overflow:hidden;border-radius:12px}
header:before{content:'';position:absolute;right:-40px;top:-104px;width:255px;height:255px;
border-radius:50%;background:repeating-radial-gradient(ellipse,#c4a4ff 0 1px,transparent 1px 9px);
transform:scaleX(1.3) rotate(-23deg);opacity:.28;pointer-events:none}
header b{font:700 23px Georgia;letter-spacing:.05em}
header b:after{content:' •';color:var(--sun)}
header small{display:block;color:#ddc8ff;font:13px Consolas,monospace;margin-top:.85rem}
h1,summary{font:normal clamp(27px,4vw,44px)/1.2 Georgia;letter-spacing:-.03em}
h1{margin:.65em 0 .2em;position:relative}
summary{font-size:clamp(21px,3vw,27px);cursor:pointer}
summary::marker{font-size:14px;color:var(--accent)}
nav{display:flex;flex-wrap:wrap;gap:.45rem 1rem;margin:20px 0;font-size:14px}
a{color:var(--accent);text-decoration:underline;text-underline-offset:3px}
details{margin:.8rem 0;padding:clamp(12px,2.4vw,28px);background:var(--card);border:1px solid var(--line);border-radius:10px}
h3{font-size:15px;margin-top:1.55rem}
p{max-width:92ch;margin:.8rem 0}
div{overflow:auto;max-height:36rem;margin:1rem 0}
table{width:100%;border-spacing:0;font-size:14px}
th,td{text-align:right;padding:8px 10px;border-bottom:1px solid var(--line);white-space:pre-wrap;
min-width:5rem;vertical-align:top}
th{font-size:13px;font-weight:600;background:var(--paper);position:sticky;top:0;z-index:1;min-width:6.5rem}
th:first-child,td:first-child{text-align:left;min-width:8rem}
tr:hover td{background:var(--paper)}
.graph{min-width:140px;width:44%}
.track{display:block;position:relative;background:var(--haze);height:12px;margin:5px 0}
.fill{display:block;height:100%;background:var(--accent)}
.plot{display:block;position:relative;margin:1.75rem .4rem;height:30px}
.plot i,.plot em,.plot b{display:block;position:absolute;box-sizing:border-box}
.plot i{top:12px;height:7px;border:1px solid var(--ink);border-block:none}
.plot i:after{content:'';position:absolute;top:3px;inset-inline:0;border-top:1px solid var(--ink)}
.plot em{top:3px;height:24px;background:var(--haze);border:1px solid var(--accent)}
.plot b{height:30px;width:3px;background:var(--accent)}
.axis{display:flex;justify-content:space-between;font:13px Consolas,monospace;color:var(--muted)}
footer{color:var(--muted);font-size:13px;margin:1rem 0}
@media print{body,main,details{margin:0;color:black;background:white;width:auto}
nav{display:none}header{color:black;background:white}header small{color:black}
div{max-height:none;overflow:visible}th,td{font-size:9pt;white-space:normal;min-width:0;padding:4px}
tr{break-inside:avoid}summary{break-after:avoid}}
"""


@dataclass
class Section:
    key: str
    title: str
    blocks: list[str] = field(default_factory=list)


class Document:
    """Keep the rendered content together with its navigation entry."""

    def __init__(self, options: Export) -> None:
        self.html = options.format == "html"
        self.lang = options.lang
        self.theme = options.theme
        self.sections: list[Section] = []

    def t(self, ru: str, en: str) -> str:
        return ru if self.lang == "ru" else en

    def start(self, key: str, ru: str, en: str) -> None:
        self.sections.append(Section(key, self.t(ru, en)))

    def append_block(self, content: str) -> None:
        """Insert an already escaped fragment into the current section."""
        self.sections[-1].blocks.append(content)

    def text(self, value: str, heading: bool = False) -> None:
        tag = "h3" if heading else "p"
        self.append_block(
            f"<{tag}>{escape(value)}</{tag}>"
            if self.html
            else ("### " if heading else "") + markdown(value)
        )

    def table(
        self,
        headers: Sequence[str],
        rows: Sequence[Sequence[object]],
        bars: Sequence[float | None] | None = None,
    ) -> None:
        """Chart labels are also the source table. Missing bars never encode suppressed counts."""
        if not rows:
            self.text(self.t("Нет данных для этого раздела.", "No data for this section."))
            return
        if not self.html:
            lines = [headers, ["---"] * len(headers), *rows]
            self.append_block(
                "\n".join("| " + " | ".join(markdown(v) for v in row) + " |" for row in lines)
            )
            return
        if bars is not None:
            headers = [*headers, self.t("Доля · 0–100 %", "Share · 0–100%")]
        parts = ['<div tabindex="0"><table><thead><tr>']
        parts.extend(f'<th scope="col">{escape(h)}</th>' for h in headers)
        parts.append("</tr></thead><tbody>")
        for i, row in enumerate(rows):
            parts.append("<tr>")
            parts.extend(f"<td>{escape(str(v))}</td>" for v in row)
            if bars is not None:
                width = bars[i]
                parts.append('<td class="graph">')
                if width is not None:
                    title = escape(" · ".join(map(str, row)))
                    parts.append(
                        f'<span class="track" title="{title}"><span class="fill" style="width:{max(0, min(width, 100)):.6f}%"></span></span>'
                    )
                parts.append("</td>")
            parts.append("</tr>")
        parts.append("</tbody></table></div>")
        self.append_block("".join(parts))

    def finish(self, title: str, caption: str, note: str) -> str:
        if not self.html:
            sections = [f"# DAIL · {title}", markdown(caption), markdown(note)]
            for section in self.sections:
                sections.extend(["## " + section.title, *section.blocks])
            return "\n\n".join(sections) + "\n"
        nav = "".join(f'<a href="#{s.key}">{escape(s.title)}</a>' for s in self.sections)
        body = "".join(
            f'<details id="{s.key}" open><summary>{escape(s.title)}</summary>{"".join(s.blocks)}</details>'
            for s in self.sections
        )
        return f"""<!doctype html>
<html lang="{self.lang}" data-theme="{self.theme}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DAIL · {escape(title)}</title><style>{STYLE}</style></head>
<body><main id="top"><header><b>DAIL</b><h1>{escape(title)}</h1>
<small>{escape(caption)}</small></header><p>{escape(note)}</p>
<nav>{nav}</nav>{body}<footer><a href="#top">{self.t("К началу", "Back to top")}</a> · DAIL</footer>
</main></body></html>"""


class AuditDocument(Document):
    """One saved result, with consistent access and small-group suppression across sections."""

    def __init__(self, db: DuckDBPyConnection, run: dict, options: Export) -> None:
        super().__init__(options)
        self.db = db
        self.run = run
        self.options = options
        self.public = options.mode == "external"
        self.raw = options.mode == "detailed" and options.raw
        self.comments = options.mode == "detailed" and options.comments
        self.data = run["data"]
        self.columns = self.data["columns"]
        self.rows = self.data["rows"]
        self.settings = run["settings"]
        self.profiles = run["profiles"]
        self.findings = run["findings"]
        self.ids = {f["id"]: i for i, f in enumerate(self.findings, 1)}
        self.sensitive = {i for i, col in enumerate(self.columns) if private(col)}
        self.sensitive.update(self.data.get("sensitiveColumns", []))
        self.names = [
            self.t("Поле ", "Field ") + str(i + 1).zfill(2)
            if self.public or i in self.sensitive
            else safe(name)
            for i, name in enumerate(self.columns)
        ]
        self.rule_id = {r["id"]: str(i) for i, r in enumerate(self.settings["rules"], 1)}
        self.field = self.t("Столбец", "Column")
        self.records = self.t("Записи", "Records")
        self.share = self.t("Доля", "Share")

    def label(self, code: str) -> str:
        return self.t(*LABELS.get(code, ("Прочее", "Other")))

    def number(self, x: object) -> str:
        if x is None:
            return "—"
        s = f"{x:.12g}" if isinstance(x, float) else str(x)
        return s.replace(".", ",") if self.lang == "ru" else s

    def suppressed(self, n: int, base: int | None = None) -> bool:
        return self.public and (0 < n < 5 or (base is not None and 0 < base - n < 5))

    def count(self, n: int, base: int | None = None) -> str:
        return "•" if self.suppressed(n, base) else str(n)

    def ratio(self, n: int, base: int) -> str:
        if self.suppressed(n, base):
            return "•"
        if not base:
            return "—"
        pct = 100 * n / base
        if 0 < pct < 0.01:
            return self.t("< 0,01 %", "< 0.01 %")
        if 99.99 < pct < 100:
            return self.t("> 99,99 %", "> 99.99 %")
        return self.number(round(pct, 2)) + " %"

    def names_for(self, indices: Sequence[int]) -> str:
        # A finding usually concerns a single column. Avoid building a full list
        # of column indices for every finding in wide datasets.
        if (
            len(indices) == len(self.columns)
            and len(indices) > 3
            and all(i == column for i, column in enumerate(indices))
        ):
            return self.t("Все столбцы", "All columns")
        return ", ".join(self.names[i] for i in indices) or "—"

    def bars(self, title: str, labels: Sequence[tuple[str, int]], total: int) -> None:
        self.text(title, True)
        self.table(
            [self.t("Группа", "Group"), self.t("Число", "Count"), self.share],
            [(label, self.count(n, total), self.ratio(n, total)) for label, n in labels],
            [
                None if not total or self.suppressed(n, total) else 100 * n / total
                for _, n in labels
            ],
        )
