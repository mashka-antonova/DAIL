"""Independent, local HTML and Markdown views of the same completed audit.

Output is a positive projection of the saved result. Never serialize raw run metadata,
unfiltered settings, a query, an exception or an application path into a report.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from server.core.errors import Problem
from server.core.privacy import safe

from . import charts, profiles, protocol, review
from .document import AuditDocument

if TYPE_CHECKING:
    from duckdb import DuckDBPyConnection

# Use the same display order and allowed section names for validation and output.
_WRITERS: dict[str, tuple[str, str, Callable[[AuditDocument], None]]] = {
    "overview": ("Обзор исследования", "Study overview", profiles.overview),
    "columns": ("Профили столбцов", "Column profiles", profiles.columns),
    "missing": ("Пропуски", "Missing values", profiles.missing),
    "duplicates": ("Совпадения", "Matches", profiles.matches),
    "formats": ("Названия и форматы", "Names and formats", profiles.formats),
    "statistics": ("Статистика и аномалии", "Statistics and anomalies", profiles.statistics),
    "rules": ("Пользовательские правила", "Custom checks", review.rules),
    "charts": ("Распределения", "Distributions", charts.distributions),
    "findings": ("Реестр находок", "Findings", review.issues),
    "decisions": ("Решения аналитика", "Analyst decisions", review.decisions),
    "guidance": ("Рекомендации и ограничения", "Guidance and limitations", review.guidance),
    "protocol": ("Протокол запуска", "Execution log", protocol.execution_log),
}
SECTIONS = tuple(_WRITERS)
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


def _heading(doc: AuditDocument) -> tuple[str, str, str]:
    t = doc.t
    title = t("Аудит качества данных", "Data quality review")
    if not doc.html:
        title = t("Протокол проверки качества", "Data quality protocol")
    caption = f"{doc.data['version']} · {doc.run['time'][:10]}"
    note = t(
        "Для внешней передачи. Имена заменены, малые группы и их дополнения скрыты знаком • при размере от 1 до 4. Анонимность не гарантируется. Проверьте отчёт перед отправкой.",
        "External sharing. Columns use aliases. Groups and complements of 1–4 are marked •. Anonymity is not guaranteed. Review this report before sharing.",
    )
    if not doc.public:
        caption = f"{safe(doc.data['name'])} · {doc.data['version']} · {doc.run['time']} · {doc.run['id'][:8]}"
        note = t(
            "Для внутренней работы. Названия и номера записей могут быть чувствительными. Проверьте отчёт перед передачей.",
            "Internal use. Names and record numbers may be sensitive. Review before sharing.",
        )
    if doc.raw or doc.comments:
        note = t(
            "Личный отчёт. По вашему выбору могут быть включены примеры или комментарии. Проверьте содержимое и храните файл в защищённом месте.",
            "Personal report. Your selection may include examples or notes. Review the content and store the file securely.",
        )
    return title, caption, note


def render(db: DuckDBPyConnection, run: dict, options: dict) -> str:
    """Preview bytes and download bytes must come from the same projection."""
    try:
        opts = Export.model_validate(options)
    except ValidationError:
        raise Problem("invalid") from None
    selected = set(opts.sections)
    if run["state"] != "done" or not selected.issubset(_WRITERS):
        raise Problem("invalid")
    report = AuditDocument(db, run, opts)
    if report.raw:
        if any(r < 1 or r > report.rows for r in opts.records):
            raise Problem("invalid")
        if opts.distribution is not None and (
            not 0 <= opts.distribution < len(report.columns)
            or opts.distribution in report.sensitive
        ):
            raise Problem("invalid")
    for key, (ru, en, writer) in _WRITERS.items():
        if key in selected:
            report.start(key, ru, en)
            writer(report)
    if report.raw:
        report.start("samples", "Личные приложения", "Personal appendix")
        protocol.samples(report)
    return report.finish(*_heading(report))
