"""One projection from local data into the reviewable, explicit Codex request.

Neither table metadata nor an audit object is serialised into the prompt.
Everything outside 'payload' is solely for the local preview and validation.
"""

import json
import re
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import Field

from server.analysis.fields import field_for_term
from server.analysis.grain import asks_grain
from server.analysis.parser import follows_previous
from server.analysis.questions import Questions
from server.analysis.ranking import find_ranking, rank_field, rank_limit
from server.assistant.context_filter import ALIAS, cell_matches, names_pattern, normal, risky
from server.assistant.projection import Projection
from server.core.contracts import Column, Strict
from server.core.errors import Problem
from server.core.privacy import private
from server.projects.dictionary import Dictionary, Update, alias
from server.projects.metadata import require_current
from server.quality.engine import ALGORITHM

Group = Literal[
    "size", "missing", "duplicates", "quality", "statistics", "comparison", "counts", "answer"
]
Section = Literal[
    "table", "study", "quality", "finding", "preparation", "comparison", "dictionary", "analysis"
]


class ContextRequest(Strict):
    question: str = Field(min_length=1, max_length=2000)
    lang: Literal["ru", "en"] = "ru"
    section: Section = "table"
    taskId: str | None = Field(None, max_length=64)
    auditId: str | None = Field(None, max_length=64)
    columnId: Column | None = None
    findingId: str | None = Field(None, max_length=200)
    columns: list[Column] | None = Field(None, min_length=1, max_length=200)
    groups: list[Group] = Field(default_factory=list, max_length=7)
    withMeaning: bool = False
    beforeId: int | None = Field(None, ge=1)
    afterId: int | None = Field(None, ge=1)


# This instruction is generated here, never supplied by a client or a table.
DICTIONARY_TASK = {
    "ru": "Опиши гранулярность таблицы и назначение каждого столбца.",
    "en": "Describe the table grain and the purpose of each column.",
}


class Context:
    def __init__(self, catalog, audits, studies):
        self.catalog = catalog
        self.audits = audits
        self.studies = studies
        self.dictionary = Dictionary(catalog)
        self.questions = Questions(catalog, self)

    def router(self):
        routes = APIRouter(
            prefix="/api/v1/projects/{project_id}/datasets/{dataset_id}/versions/{version_id}"
        )

        def selected(project_id: str, dataset_id: str, version_id: int):
            return self.catalog.dataset(project_id, dataset_id, version_id)

        scope = Depends(selected)

        @routes.get("/dictionary")
        def fields(data=scope):
            return self.dictionary.get(data, self.audit(data))

        @routes.post("/dictionary")
        def update(body: Update, data=scope):
            return self.dictionary.save(data, body)

        @routes.post("/context")
        def context(body: ContextRequest, data=scope):
            return self.build(data, body)

        return routes

    def audit(self, data, key=None):
        if not key:
            history = self.audits.history(data)
            key = next(
                (
                    item["id"]
                    for item in history["runs"]
                    if item["state"] == "done"
                    and item["algorithm"] == ALGORITHM
                    and item["revision"] == history["revision"]
                ),
                None,
            )
            if not key:
                return None
        run = self.audits.get(data, key)
        if run["state"] != "done" or run["algorithm"] != ALGORITHM:
            raise Problem("audit_changed", 409)
        return run

    def names(self, data):
        # A question might still use a name from a previous version.
        with self.catalog.connection() as db:
            project = db.execute(
                "SELECT name FROM projects WHERE id=?", (data["projectId"],)
            ).fetchone()[0]
            forbidden = names_pattern([normal(project), normal(data["name"])])
            titles = {}
            rows = db.execute(
                """SELECT json_extract(metadata,'$.columns') FROM datasets WHERE id=?
                   UNION ALL
                   SELECT json_extract(info,'$.columns') FROM table_versions WHERE dataset=?""",
                (data["id"], data["id"]),
            )
            for (labels,) in rows:
                for i, name in enumerate(json.loads(labels)):
                    titles.setdefault(normal(name).casefold(), set()).add(alias(i))
        return forbidden, titles

    def project_text(self, data, body, fields, warnings, report_source):
        forbidden, titles = self.names(data)
        pattern = names_pattern(titles)
        dictionary = report_source == "dictionary_ai"
        question = DICTIONARY_TASK[body.lang] if dictionary else normal(body.question)
        aliases = {f["alias"] for f in fields}
        replacement = None
        if not dictionary and pattern and pattern.search(question):

            def replace(match):
                options = titles.get(match.group().casefold(), set())
                if len(options) == 1 and options <= aliases:
                    return next(iter(options))
                return match.group()

            suggestion = pattern.sub(replace, question)
            if suggestion != question:
                replacement = suggestion
            warnings.add("headers")
        limit = rank_limit(question) if body.section == "analysis" else None
        # Exempt the number of requested ranks only. The full phrase is still
        # checked for project names, credentials and matches with cells.
        scan = question[: limit.start(1)] + " " + question[limit.end(1) :] if limit else question
        unsafe = not dictionary and (
            not question
            or risky(scan, aliases, forbidden)
            or private(question)
            or bool(forbidden and forbidden.search(ALIAS.sub(" ", question)))
        )
        columns = []
        text = ["" if dictionary else question]
        meanings = {}
        matched_text = None
        for f in fields:
            item = {"id": f["alias"], "type": f["type"]}
            card = f["card"]
            if body.withMeaning and card["share"] and not f["sensitive"]:
                if card["semantic"] != "unknown":
                    item["semantic_type"] = card["semantic"]
                for key in ("description", "unit", "role"):
                    value = normal(card[key])
                    if not value:
                        continue
                    if risky(value, aliases, forbidden) or (pattern and pattern.search(value)):
                        warnings.add("unsafeMeaning")
                        continue
                    item[key] = value
                    meanings[len(text)] = (item, key)
                    text.append(value)
            columns.append(item)
        if sum(map(len, text)) > 8000:
            warnings.add("tooLong")
        elif not unsafe and "headers" not in warnings:
            matches = cell_matches(
                self.catalog.snapshot(data), text, limit.span(1) if limit else None
            )
            if 0 in matches or (matches and not report_source):
                matched_text = matches.get(0)
                warnings.add("cells")
            elif matches:
                # Optional descriptions may be safely omitted from a reviewed
                # report. Never forward a partial description or change the card.
                warnings.add("unsafeMeaning")
                for index in matches:
                    item, key = meanings[index]
                    del item[key]
        if unsafe:
            warnings.add("sensitive")
            if re.search(r"\d", ALIAS.sub(" ", scan)):
                warnings.add("numbers")
        blocked = bool(warnings & {"sensitive", "headers", "cells", "tooLong"})
        if blocked:
            # Even a client ignoring the warning must not get a sendable copy.
            columns = [{"id": c["id"], "type": c["type"]} for c in columns]
        return columns, "" if blocked else question, replacement, matched_text

    def report(self, data, body, titles):
        """Only this explicitly reviewed report flow may include ordinary headings."""
        if body.section != "analysis" or not body.taskId or set(body.groups) - {"size"}:
            raise Problem("invalid")
        entry = self.questions.get(data, body.taskId)
        if entry["result"] or entry["source"] not in {
            "report",
            "dictionary_ai",
            "ai",
            "auto",
            "review",
        }:
            raise Problem("preview_stale", 409)
        if body.question != entry["question"]:
            raise Problem("invalid")
        structure = entry["source"] == "dictionary_ai" or asks_grain(entry["question"])
        if (
            entry["source"] in {"auto", "review"}
            and not structure
            and find_ranking(data, body.question)
        ):
            # Old drafts can be reopened and completed without sending anything.
            return {
                "blocked": True,
                "localRanking": True,
                "warnings": [],
                "replacement": None,
                "payload": {"question": "", "columns": [], "facts": [], "task": "analysis"},
            }
        result = self.build(data, body, report=True)
        if result["replacement"]:
            body = body.model_copy(update={"question": result["replacement"]})
            result = self.build(data, body, report=True)
        if result.get("matchedText"):
            # A common noun may also be a value (e.g. a book title). Replace
            # only unambiguous fields or a redundant grammatical qualifier,
            # then run the same full checks on the actual outgoing question.
            question = normal(body.question)
            if structure:
                question = re.sub(
                    r"\b(?:(?:одна|одну|одной)\s+(?=строк[аеу]|запис[ьи])"
                    r"|(?:one|a single)\s+(?=row\b|record\b))",
                    "",
                    question,
                    flags=re.I,
                )
            term = result["matchedText"]
            names = data["columns"]
            column = rank_field(names, term) or field_for_term(names, term)
            if column:
                # Only change the actual collision. In particular, keep the rest
                # of the requested operation and any other filter terms intact.
                question = re.sub(
                    r"(?<!\w)" + re.escape(term) + r"(?!\w)",
                    alias(int(column[1:])),
                    question,
                    flags=re.I,
                )
            if question != body.question:
                result = self.build(
                    data, body.model_copy(update={"question": question}), report=True
                )
        if result["blocked"]:
            return result
        payload = result["payload"]
        payload["task"] = "structure" if structure else "analysis"
        if not structure and (limit := rank_limit(payload["question"])):
            payload["rankLimit"] = int(limit[1])
        if titles:
            forbidden, _ = self.names(data)
            for col in payload["columns"]:
                i = int(col["id"][7:]) - 1
                title = normal(data["columns"][i])
                if (
                    i not in data["sensitiveColumns"]
                    and re.fullmatch(r"[^\W\d_][\w .()%-]{0,79}", title)
                    and not risky(title, set(), forbidden)
                    and not re.search(
                        r"passw|secret|token|key\b|phone|mobile|e.?mail|address|passport|"
                        r"full.?name|first.?name|last.?name|birth|login|password|person|"
                        r"фамили|имя|отчеств|фио|почт|телефон|адрес|рождени|паспорт|парол|снилс|инн",
                        title,
                        re.I,
                    )
                ):
                    col["title"] = title
        if entry["previousId"] and not structure and follows_previous(entry["question"]):
            parent = self.questions.get(data, entry["previousId"])
            s = parent["spec"]
            if not parent["result"].get("grain"):
                allowed = {c["id"] for c in payload["columns"]}
                refs = {k: alias(int(s[k][1:])) for k in ("group", "measure") if s[k]}
                if set(refs.values()) <= allowed:
                    payload["previous"] = {
                        "metric": s["metric"],
                        "period": s["period"],
                        "filtered": bool(s["filters"]),
                        **refs,
                    }
        return result

    def build(self, data, body: ContextRequest, *, report=False):
        with self.catalog.connection() as db:
            require_current(db, data, None)
        if not body.question.strip():
            raise Problem("invalid")
        if len(set(body.groups)) != len(body.groups):
            raise Problem("invalid")
        entry, runs, run = self._sources(data, body)
        fields, selected = self._select_fields(data, body, run)
        projection = Projection(data, fields, body)
        warnings = projection.warnings
        columns, question, replacement, matched_text = self.project_text(
            data, body, fields, warnings, entry["source"] if report else None
        )
        payload = {
            "question": question,
            "lang": body.lang,
            "section": body.section,
            "columns": columns,
            "facts": projection.facts,
        }
        if body.columnId in selected:
            payload["focus"] = alias(int(body.columnId[1:]))
        if question:
            self._add_facts(data, body, projection, payload, entry, runs, run)
        return {
            "payload": payload,
            "blocked": not question,
            "warnings": sorted(warnings),
            "replacement": replacement,
            **({"matchedText": matched_text} if matched_text else {}),
        }

    def _sources(self, data, body: ContextRequest):
        """Resolve the selected question or study, then its pinned audit."""
        entry = None
        if body.section == "analysis":
            if (
                not body.taskId
                or body.findingId
                or body.auditId
                or body.beforeId
                or body.afterId
                or set(body.groups) - {"size", "answer"}
            ):
                raise Problem("invalid")
            entry = self.questions.get(data, body.taskId)
            task = None
        else:
            if "answer" in body.groups:
                raise Problem("invalid")
            task = self.studies.get(data, body.taskId) if body.taskId is not None else None
        if task and (task["status"] == "stale" or not task["active"]):
            raise Problem("version_changed", 409)
        runs = [
            step["run"]
            for step in (task or {}).get("steps", [])
            if step["status"] == "done" and step["run"]
        ]
        if body.auditId == "":
            raise Problem("invalid")
        key = body.auditId or next(
            (r["result"]["auditId"] for r in runs if r["kind"] == "audit"), None
        )
        run = self.audit(data, key)
        if body.findingId is not None and (
            not run or not any(f["id"] == body.findingId for f in run["findings"])
        ):
            raise Problem("not_found", 404)
        return entry, runs, run

    def _select_fields(self, data, body: ContextRequest, run):
        fields = self.dictionary.get(data, run)["fields"]
        available = {f["columnId"] for f in fields}
        selected = set(body.columns) if body.columns is not None else available
        if (
            selected - available
            or (body.columns is not None and len(selected) != len(body.columns))
            or (body.columnId and body.columnId not in available)
        ):
            raise Problem("invalid")
        fields = [f for f in fields if f["columnId"] in selected]
        return fields, selected

    def _add_facts(
        self, data, body: ContextRequest, projection: Projection, payload, entry, runs, run
    ):
        warnings = projection.warnings
        if entry:
            projection.answer(entry)
            if any(f["metric"].startswith("answer_") for f in payload["facts"]):
                spec = entry["spec"]
                payload["calculation"] = {
                    "metric": spec["metric"],
                    "period": spec["period"],
                    "filtered": bool(spec["filters"]),
                    **{key: alias(int(spec[key][1:])) for key in ("measure", "group") if spec[key]},
                }
        if finding := projection.audit(run, body.findingId):
            payload["finding"] = finding
        projection.study(runs)
        if "comparison" in body.groups:
            if body.beforeId is not None or body.afterId is not None:
                if body.beforeId is None or body.afterId is None:
                    raise Problem("invalid")
                projection.compare(self, data, body.beforeId, body.afterId)
            elif data["parentId"]:
                projection.compare(self, data, data["parentId"], data["versionId"])
            elif not projection.operations:
                warnings.add("noComparison")
        if projection.counts.hidden:
            warnings.add("small")
        if projection.operations:
            payload["operations"] = sorted(projection.operations)
