"""Independent, local HTML and Markdown views of the same completed audit.

Output is a positive projection of the saved result. Never serialize raw run metadata,
unfiltered settings, a query, an exception or an application path into a report.
"""

import re
import unicodedata
from collections import Counter
from html import escape
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .import_csv import Problem

SECTIONS = (
    "overview",
    "columns",
    "missing",
    "duplicates",
    "formats",
    "statistics",
    "rules",
    "charts",
    "findings",
    "decisions",
    "guidance",
    "protocol",
)
MAX_CATEGORIES = 5000
MAX_RECORDS = 20


class Export(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    mode: Literal["external", "standard", "detailed"] = "external"
    lang: Literal["ru", "en"] = "ru"
    theme: Literal["light", "dark", "system"] = "system"
    format: Literal["html", "md"] = "html"
    sections: list[str] = Field(
        default_factory=lambda: list(SECTIONS), min_length=1, max_length=len(SECTIONS)
    )
    raw: bool = False
    records: list[int] = Field(default_factory=list, max_length=MAX_RECORDS)
    distribution: int | None = None
    comments: bool = False


# Hide whole fields, never partially mask credentials. Only the explicit personal
# option can include cell examples, and even there sensitive columns stay hidden.
SENSITIVE = re.compile(
    r"password|passwd|passphrase|парол|секрет|токен|ключ.{0,8}api|api.{0,8}ключ|"
    r"authorization|(?:bearer|basic)\s|secret|(?:api|access|private|signing|auth|ssh)[\W_]*key|"
    r"access[\W_]*token|refresh[\W_]*token|token|cookie|(?:^|[\W_])(pwd|jwt|pass)(?:[\W_]|$)|"
    r"-----begin|sk[-_](?:proj-|live_|test_)?[a-z0-9_-]{6,}|gh[pours]_|github_pat_|"
    r"akia[a-z0-9]{16}|eyj[a-z0-9_-]{5,}\.|[a-z0-9_+-]{30,}|"
    r"[a-z]{2,20}://|[a-z]:[\\/]|\\\\|(?:^|[\s\(\[\"'=])(?:~?/\w|\.{1,2}[\\/])|%[\w]+%[\\/]|"
    r"(?:^|[\s(])[\w.-]+\\[\w.-]+|(?:^|[\s(])(?:home|users|documents|appdata)/",
    re.IGNORECASE,
)


def private(value):
    # Do not scan or expose enormous cells, including pasted configuration files.
    if len(str(value)) > 4096:
        return True
    probe = unicodedata.normalize("NFKC", str(value))
    probe = "".join(c for c in probe if unicodedata.category(c) != "Cf")
    return SENSITIVE.search(probe)


def safe(value):
    if private(value):
        return "•••"
    value = str(value)
    literal = "".join(
        {"\n": "↵", "\r": "↵", "\t": "⇥"}.get(c, c)
        for c in value
        if c in "\n\r\t" or unicodedata.category(c) not in ("Cc", "Cf", "Cs")
    )
    if literal.lstrip().startswith(("=", "+", "-", "@")):
        literal = "'" + literal
    return (literal[:240] + "…" if len(literal) > 240 else literal) or "∅"


def markdown(s):
    # All variable text is inline. Break table and Markdown syntax and block raw tags.
    return re.sub(r"([\\`|*_\[\]{}~])", r"\\\1", escape(str(s), quote=False))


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


class Document:
    """The same section selection, totals and redaction feed both output formats."""

    def __init__(self, options):
        self.html = options.format == "html"
        self.lang = options.lang
        self.theme = options.theme
        self.toc = []
        self.blocks = []
        self.sections = options.sections
        self.visible = False

    def t(self, ru, en):
        return ru if self.lang == "ru" else en

    def start(self, key, ru, en):
        self.visible = key in self.sections or key == "samples"
        if self.visible:
            title = self.t(ru, en)
            self.toc.append((key, title))
            self.blocks.append([])
        return self.visible

    def text(self, value, heading=False):
        if not self.visible:
            return
        tag = "h3" if heading else "p"
        self.blocks[-1].append(
            f"<{tag}>{escape(value)}</{tag}>"
            if self.html
            else ("### " if heading else "") + markdown(value)
        )

    def table(self, headers, rows, bars=None):
        """Chart labels are also the source table. Missing bars never encode suppressed counts."""
        if not self.visible:
            return
        rows = list(rows)
        if not rows:
            self.text(self.t("Нет данных для этого раздела.", "No data for this section."))
            return
        if not self.html:
            lines = [headers, ["---"] * len(headers), *rows]
            self.blocks[-1].append(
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
                title = escape(" · ".join(map(str, row)))
                width = bars[i]
                parts.append('<td class="graph">')
                if width is not None:
                    parts.append(
                        f'<span class="track" title="{title}"><span class="fill" style="width:{max(0, min(width, 100)):.6f}%"></span></span>'
                    )
                parts.append("</td>")
            parts.append("</tr>")
        parts.append("</tbody></table></div>")
        self.blocks[-1].append("".join(parts))

    def finish(self, title, caption, note):
        if not self.html:
            sections = [f"# DAIL · {title}", markdown(caption), markdown(note)]
            for (_, heading), blocks in zip(self.toc, self.blocks, strict=True):
                sections.extend(["## " + heading, *blocks])
            return "\n\n".join(sections) + "\n"
        nav = "".join(f'<a href="#{key}">{escape(h)}</a>' for key, h in self.toc)
        body = "".join(
            f'<details id="{key}" open><summary>{escape(h)}</summary>{"".join(blocks)}</details>'
            for (key, h), blocks in zip(self.toc, self.blocks, strict=True)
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


# Canonical engine codes only. No user-authored labels may enter the public mode.
LABELS = {
    "integer": ("Целое", "Integer"),
    "decimal": ("Десятичное", "Decimal"),
    "boolean": ("Логическое", "Boolean"),
    "text": ("Текст", "Text"),
    "date": ("Дата", "Date"),
    "time": ("Время", "Time"),
    "datetime": ("Дата и время", "Date and time"),
    "percent": ("Процент", "Percentage"),
    "money": ("Деньги", "Money"),
    "mixed": ("Смешанный тип", "Mixed type"),
    "unknown": ("Мало данных", "Insufficient data"),
    "id": ("Идентификатор", "Identifier"),
    "number": ("Число", "Number"),
    "category": ("Категория", "Category"),
    "error": ("Ошибка", "Error"),
    "warning": ("Предупреждение", "Warning"),
    "observation": ("Наблюдение", "Observation"),
    "review": ("Требует проверки", "Needs review"),
    "confirmed": ("Подтверждена", "Confirmed issue"),
    "accepted": ("Допустимо", "Accepted"),
    "deferred": ("Отложено", "Deferred"),
    "resolved": ("Исправлено", "Resolved"),
    "header": ("Название поля", "Column name"),
    "empty": ("Пустые ячейки", "Empty cells"),
    "space": ("Только пробелы", "Whitespace only"),
    "token": ("Текстовые маркеры", "Text markers"),
    "service": ("Служебные значения", "Sentinels"),
    "missing": ("Пропуски", "Missing"),
    "highMissing": ("Много пропусков", "High missing share"),
    "emptyColumn": ("Пустой столбец", "Empty column"),
    "emptyRows": ("Пустые строки", "Empty rows"),
    "constant": ("Одно значение", "Constant"),
    "candidateKey": ("Возможный ключ", "Potential key"),
    "identifier": ("Возможный идентификатор", "Possible identifier"),
    "spaces": ("Крайние пробелы", "Outer spaces"),
    "invisible": ("Невидимые символы", "Invisible characters"),
    "case": ("Варианты регистра", "Case variants"),
    "short": ("Короткая строка", "Short text"),
    "long": ("Длинная строка", "Long text"),
    "rare": ("Редкие категории", "Rare categories"),
    "dominant": ("Доминирование", "Dominant category"),
    "zero": ("Нули", "Zeros"),
    "negative": ("Отрицательные значения", "Negatives"),
    "outlier": ("Возможные выбросы", "Potential outliers"),
    "ambiguous": ("Неоднозначный формат", "Ambiguous format"),
    "invalid": ("Не распознано", "Unrecognised value"),
    "leading": ("Начальные нули", "Leading zeros"),
    "mixedFormat": ("Разные форматы", "Mixed formats"),
    "rule": ("Правило", "Rule"),
    "units": ("Разные единицы", "Mixed units"),
    "precision": ("Потеря точности", "Precision risk"),
    "timezone": ("Разные часовые пояса", "Mixed time zone conventions"),
    "profile": ("Профилирование", "Profiling"),
    "exact": ("Полные совпадения", "Exact matches"),
    "normalized": ("С нормализацией", "Normalised matches"),
    "key": ("По ключу", "Key matches"),
    "conflict": ("Противоречия", "Conflicts"),
    "missingKey": ("Неполный ключ", "Incomplete key"),
    "rules": ("Правила", "Rules"),
    "required": ("Заполненность", "Required"),
    "unique": ("Уникальность", "Unique"),
    "min": ("Минимум", "Minimum"),
    "max": ("Максимум", "Maximum"),
    "range": ("Диапазон", "Range"),
    "allowed": ("Категории", "Allowed categories"),
    "type": ("Тип", "Type"),
    "format": ("Формат", "Format"),
    "length": ("Длина", "Length"),
    "duplicate": ("Повтор", "Duplicate"),
    "repeated": ("Повторные пробелы", "Repeated spaces"),
    "collision": ("Конфликт имён", "Name collision"),
    "style": ("Стиль", "Style"),
    "special": ("Спецсимволы", "Special characters"),
    "scripts": ("Разные алфавиты", "Mixed scripts"),
    "generic": ("Шаблонное имя", "Generic name"),
    "reserved": ("Слово SQL", "SQL keyword"),
    "database": ("Ограничение БД", "Database constraint"),
    "ignore": ("Пропускать", "Skip"),
    "fail": ("Нарушение", "Fail"),
}


class AuditDocument(Document):
    def __init__(self, db, run, options):
        super().__init__(options)
        self.db = db
        self.run = run
        self.options = options
        self.public = options.mode == "external"
        self.personal = options.mode == "detailed"
        self.raw = self.personal and options.raw
        self.data = run["data"]
        self.cols = self.data["columns"]
        self.rows = self.data["rows"]
        self.settings = run["settings"]
        self.profiles = run["profiles"]
        self.findings = run["findings"]
        self.ids = {f["id"]: i for i, f in enumerate(self.findings, 1)}
        self.sensitive = {i for i, col in enumerate(self.cols) if private(col)}
        self.sensitive.update(self.data.get("sensitiveColumns", []))
        self.names = [
            self.t("Поле ", "Field ") + str(i + 1).zfill(2)
            if self.public or i in self.sensitive
            else safe(name)
            for i, name in enumerate(self.cols)
        ]
        self.rule_id = {r["id"]: str(i) for i, r in enumerate(self.settings["rules"], 1)}
        self.field = self.t("Столбец", "Column")
        self.records = self.t("Записи", "Records")
        self.share = self.t("Доля", "Share")

    def label(self, code):
        return self.t(*LABELS.get(code, ("Прочее", "Other")))

    def num(self, x):
        if x is None:
            return "—"
        s = f"{x:.12g}" if isinstance(x, float) else str(x)
        return s.replace(".", ",") if self.lang == "ru" else s

    def suppressed(self, n, base=None):
        return self.public and (0 < n < 5 or (base is not None and 0 < base - n < 5))

    def count(self, n, base=None):
        return "•" if self.suppressed(n, base) else str(n)

    def ratio(self, n, base):
        if self.suppressed(n, base):
            return "•"
        if not base:
            return "—"
        pct = 100 * n / base
        if 0 < pct < 0.01:
            return self.t("< 0,01 %", "< 0.01 %")
        if 99.99 < pct < 100:
            return self.t("> 99,99 %", "> 99.99 %")
        return self.num(round(pct, 2)) + " %"

    def names_for(self, indices):
        if list(indices) == list(range(len(self.cols))) and len(indices) > 3:
            return self.t("Все столбцы", "All columns")
        return ", ".join(self.names[i] for i in indices) or "—"

    def bars(self, title, labels, total):
        self.text(title, True)
        labels = list(labels)
        self.table(
            [self.t("Группа", "Group"), self.t("Число", "Count"), self.share],
            [(label, self.count(n, total), self.ratio(n, total)) for label, n in labels],
            [
                None if not total or self.suppressed(n, total) else 100 * n / total
                for _, n in labels
            ],
        )

    def build(self):
        t = self.t
        title = t("Аудит качества данных", "Data quality review")
        if not self.html:
            title = t("Протокол проверки качества", "Data quality protocol")
        caption = f"{self.data['version']} · {self.run['time'][:10]}"
        note = t(
            "Для внешней передачи. Имена заменены, малые группы и их дополнения скрыты знаком • при размере от 1 до 4. Анонимность не гарантируется. Проверьте отчёт перед отправкой.",
            "External sharing. Columns use aliases. Groups and complements of 1–4 are marked •. Anonymity is not guaranteed. Review this report before sharing.",
        )
        if not self.public:
            caption = f"{safe(self.data['name'])} · {self.data['version']} · {self.run['time']} · {self.run['id'][:8]}"
            note = t(
                "Для внутренней работы. Названия и номера записей могут быть чувствительными. Проверьте отчёт перед передачей.",
                "Internal use. Names and record numbers may be sensitive. Review before sharing.",
            )
        if self.raw or (self.personal and self.options.comments):
            note = t(
                "Личный отчёт. По вашему выбору могут быть включены примеры или комментарии. Проверьте содержимое и храните файл в защищённом месте.",
                "Personal report. Your selection may include examples or notes. Review the content and store the file securely.",
            )
        if self.start("overview", "Обзор исследования", "Study overview"):
            self.overview()
        if self.start("columns", "Профили столбцов", "Column profiles"):
            self.columns()
        if self.start("missing", "Пропуски", "Missing values"):
            self.missing()
        if self.start("duplicates", "Совпадения", "Matches"):
            self.matches()
        if self.start("formats", "Названия и форматы", "Names and formats"):
            self.formats()
        if self.start("statistics", "Статистика и аномалии", "Statistics and anomalies"):
            self.statistics()
        if self.start("rules", "Пользовательские правила", "Custom checks"):
            self.rules()
        if self.start("charts", "Распределения", "Distributions"):
            self.charts()
        if self.start("findings", "Реестр находок", "Findings"):
            self.issues()
        if self.start("decisions", "Решения аналитика", "Analyst decisions"):
            self.decisions()
        if self.start("guidance", "Рекомендации и ограничения", "Guidance and limitations"):
            self.guidance()
        if self.start("protocol", "Протокол запуска", "Execution log"):
            self.protocol()
        if self.raw:
            self.start("samples", "Личные приложения", "Personal appendix")
            self.samples()
        return self.finish(title, caption, note)

    def overview(self):
        t = self.t
        total = self.rows * len(self.cols)
        missed = self.run["missing"]["total"]
        counts = Counter(f["severity"] for f in self.findings)
        if self.personal and self.options.comments and self.settings.get("question"):
            self.text(safe(self.settings["question"]))
        self.text(
            t(
                "Проверены все записи текущей версии независимо от страницы просмотра. Исходная таблица сохранена.",
                "The audit covered every record across all pages. The original version is unchanged.",
            )
        )
        self.table(
            [
                t("Записей", "Records"),
                t("Полей", "Fields"),
                t("Ячеек", "Cells"),
                t("Заполнено", "Filled"),
                self.share,
                t("Пропущено", "Missing"),
                self.share,
            ],
            [
                [
                    self.rows,
                    len(self.cols),
                    total,
                    self.count(total - missed, total),
                    self.ratio(total - missed, total),
                    self.count(missed, total),
                    self.ratio(missed, total),
                ]
            ],
        )
        self.table(
            [
                t("Находки", "Findings"),
                *[self.label(k) for k in ("error", "warning", "observation")],
            ],
            [[len(self.findings), counts["error"], counts["warning"], counts["observation"]]],
        )
        pending = sum(f.get("status", "review") in {"review", "deferred"} for f in self.findings)
        accepted = sum(f.get("status") == "accepted" for f in self.findings)
        self.text(
            t(
                f"Ожидают рассмотрения или отложены — {pending}. Допустимыми признаны {accepted}.",
                f"Awaiting review or deferred — {pending}. Accepted — {accepted}.",
            )
        )
        if not self.public:
            self.text(
                (t("Исходный CSV · ", "Source CSV · ") if self.data.get("parentId") else "")
                + f"{self.data['bytes']} {t('байт', 'bytes')} · {self.data['encoding']} · "
                + t("разделитель ", "delimiter ")
                + repr(self.data["delimiter"])
            )

    def columns(self):
        t = self.t
        self.text(
            t(
                "Уникальность равна числу разных значений, делённому на число заполненных ячеек. Прочерк означает, что показатель не определён.",
                "Uniqueness is distinct values divided by filled cells. A dash denotes an undefined metric.",
            )
        )
        self.table(
            [
                self.field,
                self.label("type"),
                t("Роль", "Role"),
                t("Заполнено", "Filled"),
                t("Разных", "Distinct"),
                t("Встречаются один раз", "Singletons"),
                t("Уникальность", "Uniqueness"),
                t("Длина мин. / сред. / макс.", "Length min / mean / max"),
            ],
            [
                (
                    self.names[i],
                    self.label(p["type"]),
                    self.label(p["role"]),
                    self.count(p["filled"], self.rows),
                    self.count(p["distinct"], p["filled"]),
                    self.count(p["singletons"], p["filled"]),
                    self.ratio(p["distinct"], p["filled"]),
                    "—"
                    if self.public and p["filled"] < 5
                    else " / ".join(
                        self.num(p[k]) for k in ("minLength", "meanLength", "maxLength")
                    ),
                )
                for i, p in enumerate(self.profiles)
            ],
        )

    def missing(self):
        t = self.t
        m = self.run["missing"]
        self.table(
            [
                t("Пустые записи", "Empty rows"),
                t("Без пропусков", "Complete rows"),
                t("Есть пропуск", "Incomplete rows"),
                t("Пустые столбцы", "Empty columns"),
            ],
            [
                [
                    self.count(m["emptyRows"], self.rows),
                    self.count(m["complete"], self.rows),
                    self.count(self.rows - m["complete"], self.rows),
                    sum(p["filled"] == 0 for p in self.profiles) if self.rows else "—",
                ]
            ],
        )
        kinds = ["empty", "space", "token", "service", "missing"]
        self.table(
            [self.field, *map(self.label, kinds), self.share],
            [
                (
                    self.names[i],
                    *[self.count(p[k], self.rows) for k in kinds],
                    self.ratio(p["missing"], self.rows),
                )
                for i, p in enumerate(self.profiles)
            ],
        )
        if m["patterns"]:
            self.text(t("Частые сочетания пропусков", "Frequent missing patterns"), True)
            self.table(
                [t("Столбцы", "Columns"), self.records, self.share],
                [
                    (
                        self.names_for(a["columns"]),
                        self.count(a["count"]),
                        self.ratio(a["count"], self.rows),
                    )
                    for a in m["patterns"][:10]
                    if not self.suppressed(a["count"], self.rows)
                ],
            )

    def matches(self):
        t = self.t
        self.text(
            t(
                "Полные совпадения учитывают все исходные поля без номера записи. В группе из трёх записей два повтора. Доля участников рассчитана от числа записей, участвовавших в проверке.",
                "Exact matches compare all original fields except the record number. Three matching records give two repeats. Participant share uses all eligible records.",
            )
        )
        self.table(
            [
                t("Метод", "Method"),
                t("Поля", "Fields"),
                t("Групп", "Groups"),
                t("Участников", "Participants"),
                t("Повторов", "Repeats"),
                t("Исключено", "Excluded"),
                self.share,
            ],
            [
                (
                    self.label(m["mode"]),
                    self.names_for(m["columns"]),
                    self.count(m["groups"]),
                    self.count(m["participants"], self.rows - m["excluded"]),
                    self.count(m["repeats"]),
                    self.count(m["excluded"], self.rows),
                    self.ratio(m["participants"], self.rows - m["excluded"]),
                )
                for m in self.run["matches"]
            ],
        )
        self.text(
            t(
                "Совпадение не доказывает ошибку. Удалено записей — 0.",
                "A match alone cannot establish an error. Records removed — 0.",
            )
        )
        for item in self.run["matches"]:
            if item["mode"] == "normalized":
                self.text(
                    t(
                        "Дополнительные повторы после нормализации · ",
                        "Additional repeats after normalisation · ",
                    )
                    + self.count(item["extra"])
                )

    def formats(self):
        t = self.t
        records = []
        self.text(
            t("Стиль для предпросмотра имён · ", "Naming preview style · ")
            + self.settings["style"]
            + t(". Заголовки сохранены без изменений.", ". Original headers remain unchanged.")
        )
        for i, p in enumerate(self.profiles):
            # Format masks can themselves resemble example cell contents.
            details = (
                [str(len(p["formats"]))]
                if self.public
                else [
                    f"{safe(f['name'])} × {f['count']} ({self.ratio(f['count'], p['filled'])})"
                    for f in p["formats"]
                ]
            )
            records.append(
                [
                    self.names[i],
                    ", ".join(self.label(k) for k in p["headerIssues"]) or "—",
                    *(
                        []
                        if self.public
                        else ["—" if i in self.sensitive else safe(p["suggested"])]
                    ),
                    self.label(p["type"]),
                    self.count(p["matched"], p["filled"]),
                    self.ratio(p["matched"], p["filled"]),
                    " · ".join(details) or "—",
                ]
            )
        self.table(
            [
                self.field,
                t("Заголовок", "Header"),
                *([] if self.public else [t("Вариант названия", "Suggested name")]),
                self.label("type"),
                t("Распознано", "Matched"),
                self.share,
                t("Число форматов", "Format count") if self.public else t("Форматы", "Formats"),
            ],
            records,
        )
        self.text(
            t(
                "Доли форматов даны от заполненных ячеек столбца. Типы — гипотезы.",
                "Format shares use filled cells in each column. Types are estimates.",
            )
        )

    def statistics(self):
        t = self.t
        numeric = [
            (i, p["stats"])
            for i, p in enumerate(self.profiles)
            if p.get("stats") and i not in self.sensitive
        ]
        temporal = [
            (i, p["time"])
            for i, p in enumerate(self.profiles)
            if p.get("time") and i not in self.sensitive
        ]
        if self.public:
            self.text(
                t(
                    "Для внешней передачи исключены границы диапазонов и значения наблюдений. Средние и отклонения приведены для групп от пяти наблюдений с пятью и более разными значениями.",
                    "External reports omit endpoints and observed values. Means and deviations are shown for at least five observations and five distinct values.",
                )
            )
            fields = ["mean", "std"]
            numeric = [
                (i, s)
                for i, s in numeric
                if s["n"] >= 5 and self.profiles[i]["distinct"] >= 5 and s["min"] != s["max"]
            ]
        else:
            fields = [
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
            ]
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
        if numeric or not temporal or self.public:
            self.table(
                [
                    self.field,
                    "N",
                    *[labels.get(k, k.upper()) for k in fields],
                    self.label("zero"),
                    self.label("negative"),
                    self.label("outlier"),
                    self.share,
                ],
                [
                    (
                        self.names[i],
                        s["n"],
                        *[self.num(s.get(k)) for k in fields],
                        self.count(s["zero"], s["n"]),
                        self.count(s["negative"], s["n"]),
                        self.count(s["outliers"], s["n"]) if s["lower"] is not None else "—",
                        self.ratio(s["outliers"], s["n"]) if s["lower"] is not None else "—",
                    )
                    for i, s in numeric
                ],
            )
            self.text(
                t(
                    "N — распознанные числовые наблюдения. Доля выбросов рассчитана от N.",
                    "N counts recognised numeric observations. Outlier shares use N.",
                )
            )
        if temporal and not self.public:
            self.table(
                [self.field, "Min", "Max", t("Диапазон", "Span")],
                [
                    [self.names[i], *[safe(s[k]) for k in ("min", "max", "span")]]
                    for i, s in temporal
                ],
            )

    def rules(self):
        t = self.t
        if "rules" not in self.settings["steps"]:
            self.text(t("Шаг пропущен.", "This step was skipped."))
            return
        results = {r["id"]: r for r in self.run["rules"]}
        lines = []
        for r in self.settings["rules"]:
            result = results.get(r["id"])
            name = self.label("rule") + " " + self.rule_id[r["id"]]
            spec = self.label(r["kind"])
            if not self.public and r["column"] not in self.sensitive:
                name += " · " + safe(r["name"])
                if r["kind"] in ("max", "min", "range", "length"):
                    if r.get("low") is not None:
                        spec += (" > " if r["exclusive"] else " ≥ ") + self.num(r["low"])
                    if r.get("high") is not None:
                        spec += (" < " if r["exclusive"] else " ≤ ") + self.num(r["high"])
                elif r["kind"] == "allowed":
                    spec += " · " + (
                        ", ".join(map(safe, r["values"])) if self.raw else str(len(r["values"]))
                    )
                elif r.get("expected"):
                    spec += " · " + safe(r["expected"])
            if not r["enabled"]:
                checked, count = t("Выключено", "Disabled"), "—"
            elif not result:
                checked, count = t("Не проверено", "Not checked"), "—"
            else:
                checked, count = (
                    self.count(result["checked"]),
                    self.count(result["count"], result["checked"]),
                )
            lines.append(
                [
                    name,
                    self.names[r["column"]],
                    spec,
                    self.label(r["severity"]),
                    self.label("fail" if r["kind"] == "required" else r["missing"]),
                    checked,
                    count,
                ]
            )
        self.table(
            [
                self.label("rule"),
                self.field,
                t("Условие", "Condition"),
                t("Уровень", "Severity"),
                self.label("missing"),
                t("Проверено", "Checked"),
                t("Нарушений", "Violations"),
            ],
            lines,
        )

    def charts(self):
        t = self.t
        self.bars(
            t("Доля пропусков от всех записей", "Missing share of all records"),
            [(self.names[i], p["missing"]) for i, p in enumerate(self.profiles)],
            self.rows,
        )
        self.bars(
            t("Типы столбцов", "Column types"),
            [(self.label(k), n) for k, n in Counter(p["type"] for p in self.profiles).items()],
            len(self.profiles),
        )
        self.bars(
            t("Число пропусков на запись", "Missing cells per record"),
            [(str(i), n) for i, n in enumerate(self.run["missing"]["distribution"]) if n],
            self.rows,
        )
        self.heatmap()
        for i, p in enumerate(self.profiles):
            if i in self.sensitive:
                continue
            if p["role"] == "category" and p["top"]:
                top = [
                    (
                        safe(item["value"])
                        if self.raw
                        else t("Категория ", "Category ") + str(j + 1),
                        item["count"],
                    )
                    for j, item in enumerate(p["top"])
                ]
                self.bars(
                    self.names[i]
                    + t(
                        " · Частые категории среди заполненных",
                        " · Top categories among filled cells",
                    ),
                    top,
                    p["filled"],
                )
            s = p.get("stats")
            if s and s["bins"] and not self.public:
                self.bars(
                    self.names[i]
                    + t(
                        " · Гистограмма · правая граница входит только в последний интервал",
                        " · Histogram · only the last bin includes its upper edge",
                    ),
                    [
                        (self.num(b["low"]) + " … " + self.num(b["high"]), b["count"])
                        for b in s["bins"]
                    ],
                    s["n"],
                )
                self.boxplot(i, s)

    def heatmap(self):
        indices = [
            i
            for i, p in enumerate(self.profiles)
            if p["missing"] and not self.suppressed(p["missing"], self.rows)
        ]
        if len(indices) < 2:
            return
        indices.sort(key=lambda i: self.profiles[i]["missing"], reverse=True)
        self.text(
            self.t("Совместные пропуски · количество записей", "Joint missingness · record counts"),
            True,
        )
        if len(indices) > 12:
            self.text(
                self.t(
                    "Показано 12 полей с наибольшим числом пропусков.",
                    "Showing the 12 fields with the most missing values.",
                )
            )
        indices = indices[:12]
        heat = self.run["missing"]["heat"]
        headings = [self.field, *[self.names[i] for i in indices]]
        if not self.html:
            self.table(
                headings,
                [
                    [self.names[i], *[self.count(heat[i][j], self.rows) for j in indices]]
                    for i in indices
                ],
            )
            return
        cells = [
            '<div tabindex="0"><table><thead><tr>',
            *[f'<th scope="col">{escape(h)}</th>' for h in headings],
            "</tr></thead><tbody>",
        ]
        for i in indices:
            cells.append(f"<tr><td>{escape(self.names[i])}</td>")
            for j in indices:
                n = heat[i][j]
                count = self.count(n, self.rows)
                pct = 0 if self.suppressed(n, self.rows) else n / self.rows * 48
                label = escape(f"{self.names[i]} × {self.names[j]} · {count} / {self.rows}")
                cells.append(
                    f'<td title="{label}" style="background:color-mix(in srgb,var(--axis) {pct:.3f}%,transparent)">{count}</td>'
                )
            cells.append("</tr>")
        self.blocks[-1].append("".join(cells) + "</tbody></table></div>")

    def boxplot(self, index, stats):
        low = stats.get("whiskerMin")
        high = stats.get("whiskerMax")
        if low is None or high is None:
            return
        keys = ("whiskerMin", "q1", "median", "q3", "whiskerMax")
        labels = [
            self.t("Левый ус", "Lower whisker"),
            "Q1",
            self.t("Медиана", "Median"),
            "Q3",
            self.t("Правый ус", "Upper whisker"),
        ]
        self.text(self.names[index] + self.t(" · Ящик с усами", " · Box plot"), True)
        if self.html and stats["max"] > stats["min"]:
            positions = [100 * ((stats[k] - stats["min"]) / stats["range"]) for k in keys]
            start, q1, middle, q3, end = positions
            tip = escape(
                " · ".join(f"{h} {self.num(stats[k])}" for h, k in zip(labels, keys, strict=True))
            )
            self.blocks[-1].append(
                f'<span class="plot" role="img" aria-label="{tip}" title="{tip}">'
                f'<i style="left:{start}%;width:{end - start}%"></i>'
                f'<em style="left:{q1}%;width:{q3 - q1}%"></em><b style="left:{middle}%"></b></span>'
                f'<span class="axis"><span>{self.num(stats["min"])}</span><span>{self.num(stats["max"])}</span></span>'
            )
        self.table(labels, [[self.num(stats[k]) for k in keys]])

    def issues(self):
        t = self.t
        headers = [
            "№",
            t("Проверка", "Check"),
            self.field,
            t("Уровень", "Severity"),
            t("Статус", "Status"),
            t("Число / всего", "Count / total"),
            self.share,
        ]
        if not self.public:
            headers.append(t("Примеры номеров записей", "Sample record numbers"))
        lines = []
        samples = 0
        for f in self.findings:
            name = self.label(f["code"])
            if f.get("ruleId") in self.rule_id:
                name += " " + self.rule_id[f["ruleId"]]
            n, base = f["count"], f["total"]
            header = f["code"] == "header"
            row = [
                self.ids[f["id"]],
                name,
                self.names_for(f["columns"]),
                self.label(f["severity"]),
                self.label(f.get("status", "review")),
                "—" if header else f"{self.count(n, base)} / {self.count(base)}",
                "—" if header else self.ratio(n, base),
            ]
            if not self.public:
                examples = []
                if not header and n and samples < 12:
                    from .evidence import sample_ids

                    examples = sample_ids(self.db, self.run, f, 5)
                    samples += 1
                row.append(", ".join(map(str, examples)) or "—")
            lines.append(row)
        self.table(headers, lines)
        self.text(
            t(
                "Номер находки относится к этому отчёту. Одна запись может участвовать в нескольких проверках. Замечания к заголовкам относятся к столбцу целиком.",
                "Finding numbers belong to this report. Records can be flagged more than once. Header warnings apply to the column itself.",
            )
        )
        if not self.public:
            self.text(
                t(
                    "До пяти исходных номеров для первых 12 находок с записями. Все записи доступны в DAIL.",
                    "Up to five original record numbers for the first 12 row findings. Open DAIL to inspect every row.",
                )
            )

    def decisions(self):
        t = self.t
        if self.public:
            counts = Counter(f.get("status", "review") for f in self.findings)
            self.table(
                [t("Статус", "Status"), t("Находок", "Findings")],
                [(self.label(k), v) for k, v in counts.items()],
            )
        else:
            comments = self.personal and self.options.comments
            headers = [t("Находка", "Finding"), t("Время UTC", "UTC time"), t("Статус", "Status")]
            if comments:
                headers.extend([t("Решение", "Reason"), t("Комментарий", "Comment")])
            rows = []
            for item in self.run["decisions"]:
                row = [
                    self.ids.get(item["findingId"], "—"),
                    item["time"],
                    self.label(item["status"]),
                ]
                if comments:
                    row.extend(
                        [safe(item[k]) if item.get(k) else "—" for k in ("reason", "comment")]
                    )
                rows.append(row)
            self.table(headers, rows)
        self.text(
            t(
                "Статус отражает решение аналитика. Он не меняет исходные данные и число находок.",
                "Review status records the analyst’s decision. Original data and finding counts stay unchanged.",
            )
        )
        if comparison := self.run.get("recheck"):
            self.recheck(comparison)

    def recheck(self, comparison):
        t = self.t
        previous = f"V{comparison['versionId']}"
        self.text(
            t("Повторная проверка", "Recheck") + f" · {previous} → {self.data['version']}",
            True,
        )
        gone = comparison["cleared"]
        confirmed = sum(f["status"] == "resolved" for f in gone)
        self.table(
            [
                t("Больше не обнаружено", "No longer detected"),
                self.label("resolved"),
                t("Не удалось проверить", "Unverified"),
            ],
            [
                [
                    self.count(len(gone)),
                    self.count(confirmed, len(gone)),
                    self.count(len(comparison["unverified"])),
                ]
            ],
        )
        self.text(
            t(
                "«Исправлено» подтверждает аналитик после проверки по прежним правилам. Сокращение числа проверенных записей или пропуск проверки не подтверждает исправление.",
                "Resolved requires analyst confirmation after a recheck with the same rules. Skipping a check or checking fewer records cannot confirm a fix.",
            )
        )
        if self.public:
            return
        self.text(
            t("Исходный запуск", "Source run") + f" · {comparison['time']} · {comparison['id'][:8]}"
        )

        def display(f):
            name = self.label(f["code"])
            if f.get("ruleId") in self.rule_id:
                name += " " + self.rule_id[f["ruleId"]]
            return name + " · " + self.names_for(f["columns"])

        headers = [t("Проверка", "Check"), previous, t("Статус", "Status")]
        rows = []
        for f in gone + comparison["unverified"]:
            value = (
                t("Заголовок", "Header")
                if f["code"] == "header"
                else f"{f['count']} / {f['total']}"
            )
            status = (
                self.label(f["status"])
                if "status" in f
                else t("Не удалось проверить", "Unverified")
            )
            rows.append([display(f), value, status])
        if rows:
            self.table(headers, rows)
        if comparison["decisions"]:
            names = {f["id"]: display(f) for f in gone}
            headers = [t("Проверка", "Check"), t("Время UTC", "UTC time"), t("Решение", "Decision")]
            comments = self.personal and self.options.comments
            if comments:
                headers.extend([t("Обоснование", "Reason"), t("Комментарий", "Comment")])
            rows = []
            for event in comparison["decisions"]:
                row = [names[event["findingId"]], event["time"], self.label(event["status"])]
                if comments:
                    row.extend(
                        [safe(event[k]) if event.get(k) else "—" for k in ("reason", "comment")]
                    )
                rows.append(row)
            self.table(headers, rows)

    def guidance(self):
        t = self.t
        codes = {
            f["code"]
            for f in self.findings
            if f.get("status", "review") not in ("accepted", "resolved")
        }
        if "rule" in codes:
            self.text(
                t(
                    "Сначала проверьте нарушения обязательных правил и уточните их условия с владельцем данных.",
                    "Start with mandatory rule failures and confirm the constraints with the data owner.",
                )
            )
        if {"exact", "normalized", "key", "conflict"} & codes:
            self.text(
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
            self.text(
                t(
                    "Сверьте обозначения пропусков и уточните, какие группы хуже представлены.",
                    "Review missing markers and check which groups may be underrepresented.",
                )
            )
        if {"ambiguous", "invalid", "mixed", "mixedFormat", "leading", "header"} & codes:
            self.text(
                t(
                    "Уточните регион, написание имён и роль идентификаторов. Сохраните значимые начальные нули.",
                    "Check regional conventions, column names and identifiers. Keep meaningful leading zeros.",
                )
            )
        if {"outlier", "rare", "dominant", "negative", "zero"} & codes:
            self.text(
                t(
                    "Сверьте единицы измерения и редкие наблюдения с первоисточником.",
                    "Check units and unusual observations against the source.",
                )
            )
        if {"units", "precision", "timezone"} & codes:
            self.text(
                t(
                    "Перед расчётом проверьте точность чисел, часовые пояса и совместимость единиц. Некоторые показатели могут быть недоступны.",
                    "Check numeric precision, time zones and unit compatibility. Some estimates may be unavailable.",
                )
            )
        self.text(
            t(
                "Проверки описывают эту версию файла. Пригодность данных зависит от вопроса исследования. Отсутствие нарушений выбранных правил не гарантирует точность источника.",
                "Checks describe this file version. Suitability depends on the research question. Passing every selected check cannot guarantee source accuracy.",
            )
        )

    def protocol(self):
        t = self.t
        s = self.settings
        h = s["thresholds"]
        version = self.data["version"]
        self.text(
            t(
                f"Локальный расчёт по версии {version}. Фильтры просмотра не применялись. Обращений к модели не было.",
                f"Local computation on {version}. View filters were ignored. No model was contacted.",
            )
        )
        self.text(
            f"{safe(self.run['algorithm'])} · "
            + t("План ", "Plan ")
            + str(self.run["revision"])
            + " · "
            + str(self.run["durationMs"])
            + t(" мс", " ms")
        )
        self.text(t("Шаги плана · ", "Plan steps · ") + " → ".join(map(self.label, s["steps"])))
        calls = ["profile", "missing_matrix"]
        for step in s["steps"]:
            if step in ("profile", "rules"):
                continue
            required = {"normalized": "exact", "conflict": "key"}.get(step)
            for name in (required, step):
                if name and f"match({name})" not in calls:
                    calls.append(f"match({name})")
        if self.run.get("recheck"):
            calls.append("recheck.compare")
        self.text(t("Выполненные функции · ", "Executed functions · ") + " → ".join(calls))
        if "rules" in s["steps"]:
            n = sum(r["enabled"] for r in self.run["rules"])
            self.text(
                t(
                    f"Пользовательских правил при профилировании — {n}.",
                    f"Custom rules evaluated during profiling — {n}.",
                )
            )
        skipped = [
            k for k in ("exact", "normalized", "key", "conflict", "rules") if k not in s["steps"]
        ]
        if skipped:
            self.text(t("Вне плана · ", "Outside plan · ") + ", ".join(map(self.label, skipped)))
        if "normalized" in s["steps"]:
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
            self.text(
                t("Нормализация · ", "Normalisation · ")
                + ", ".join(v for k, v in methods.items() if k in s["normalize"])
            )
        if set(s["steps"]) & {"key", "conflict"}:
            self.text(t("Ключ · ", "Key · ") + self.names_for(s["keys"]))
        if "conflict" in s["steps"]:
            self.text(t("Постоянные поля · ", "Constant fields · ") + self.names_for(s["constant"]))
        self.text(
            t("Пороги · ", "Thresholds · ")
            + " · ".join(
                [
                    self.label("rare") + " < " + self.num(h["rare"]) + " %",
                    self.label("dominant") + " > " + self.num(h["dominant"]) + " %",
                    self.label("highMissing") + " > " + self.num(h["missing"]) + " %",
                    self.label("short") + " < " + str(h["short"]),
                    self.label("long") + " > " + str(h["long"]),
                ]
            )
        )
        policies = [(t("По умолчанию", "Default"), s["global"])]
        policies.extend((self.names[int(i)], p) for i, p in s["overrides"].items())
        records = []
        for name, policy in policies:
            markers = ", ".join(map(self.label, policy["include"])) or "—"
            words = [policy["tokens"], policy["services"]]
            lists = [", ".join(map(safe, w)) if self.raw else str(len(w)) for w in words]
            records.append(
                [
                    name,
                    markers,
                    policy["region"],
                    self.label(policy["role"]) if policy["role"] != "auto" else "auto",
                    t("Да", "Yes") if policy["caseSensitive"] else t("Нет", "No"),
                    *lists,
                ]
            )
        self.table(
            [
                self.field,
                t("Включено в пропуски", "Counted as missing"),
                t("Регион", "Region"),
                t("Роль", "Role"),
                t("Учитывать регистр", "Case sensitive"),
                t("Маркеры", "Markers"),
                t("Служебные", "Sentinels"),
            ],
            records,
        )
        if not self.raw:
            self.text(
                t(
                    "Показаны размеры словарей. Для воспроизведения используйте сохранённый план в DAIL.",
                    "Dictionary sizes are shown. Use the saved DAIL plan to reproduce this run.",
                )
            )
        k = self.num(h["iqr"])
        self.text(
            t(
                "Дисперсия генеральная с делением на N. Квантили интерполированы линейно между соседями на позиции (N − 1) × p. При нескольких модах выбирается наименьшая. Значения, не распознанные как числа, и выбранные пропуски исключены из числовой статистики.",
                "Population variance divides by N. Quantiles interpolate linearly at (N − 1) × p. Modal ties use the smallest value. Unparsed and missing observations are excluded from numeric statistics.",
            )
        )
        self.text(
            f"IQR = Q3 − Q1 · x < Q1 − {k} × IQR · x > Q3 + {k} × IQR. "
            + t(
                "При N < 4 или IQR = 0 границы не определяются. За пределами границ отмечаются возможные выбросы.",
                "Fences are not estimated for N < 4 or IQR = 0. Points beyond them are potential outliers.",
            )
        )

    def samples(self):
        t = self.t
        self.text(
            t(
                "Скрытые фрагменты обозначены •••. Длинные значения сокращены до 240 символов. Формулы показаны как текст.",
                "••• marks redactions. Long values are truncated to 240 characters. Formulas are shown as text.",
            )
        )
        self.table(
            [self.field, t("Примеры", "Examples")],
            [
                [self.names[i], " · ".join(map(safe, p["examples"][:5])) or "—"]
                for i, p in enumerate(self.profiles)
                if i not in self.sensitive
            ],
        )
        if self.options.records:
            ids = sorted(set(self.options.records))
            marks = ",".join("?" for _ in ids)
            cols = [i for i in range(len(self.cols)) if i not in self.sensitive]
            select = ",".join(["rid", *(f"c{i}" for i in cols)])
            records = self.db.execute(
                f"SELECT {select} FROM src WHERE rid IN ({marks}) ORDER BY rid", ids
            ).fetchall()
            self.text(t("Выбранные записи", "Selected records"), True)
            self.table(
                ["№", *(self.names[i] for i in cols)],
                [[row[0], *map(safe, row[1:])] for row in records],
            )
        col = self.options.distribution
        if col is not None:
            rows = self.db.execute(
                f"SELECT v,n FROM p{col} WHERE NOT missing ORDER BY n DESC, v LIMIT {MAX_CATEGORIES + 1}"
            ).fetchall()
            if len(rows) > MAX_CATEGORIES:
                raise Problem("invalid")
            self.text(
                self.names[col] + t(" · Все заполненные значения", " · All non-missing values"),
                True,
            )
            self.table(
                [t("Значение", "Value"), self.records, self.share],
                [(safe(v), n, self.ratio(n, self.profiles[col]["filled"])) for v, n in rows],
            )


def render(db, run: dict, options: dict) -> str:
    """Preview bytes and download bytes must come from the same projection."""
    try:
        opts = Export.model_validate(options)
    except ValidationError:
        raise Problem("invalid") from None
    if run["state"] != "done" or set(opts.sections) - set(SECTIONS):
        raise Problem("invalid")
    report = AuditDocument(db, run, opts)
    if report.raw:
        if any(r < 1 or r > report.rows for r in opts.records):
            raise Problem("invalid")
        if opts.distribution is not None and (
            not 0 <= opts.distribution < len(report.cols) or opts.distribution in report.sensitive
        ):
            raise Problem("invalid")
    return report.build()
