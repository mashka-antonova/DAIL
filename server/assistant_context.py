"""One projection from local data into the reviewable, explicit Codex request.

Neither table metadata nor an audit object is serialised into the prompt.
Everything outside 'payload' is solely for the local preview and validation.
"""

import json
import math
import re
import unicodedata
from collections import Counter
from typing import Literal

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
from fastapi import APIRouter, Depends
from pydantic import Field

from .audit_engine import ALGORITHM
from .dictionary import Dictionary, Update, alias
from .grain import asks_grain
from .import_csv import BATCH_ROWS, Problem
from .questions import Questions
from .query_parse import field_for_term, follows_previous
from .ranking import find_ranking, rank_field, rank_limit
from .reports import private
from .transforms import Column, Strict, difference
from .versions import require_current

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


ALIAS = re.compile(r"(?<!\w)column_[0-9]+(?!\w)", re.IGNORECASE)
# This instruction is generated here, never supplied by a client or a table.
DICTIONARY_TASK = {
    "ru": "Опиши гранулярность таблицы и назначение каждого столбца.",
    "en": "Describe the table grain and the purpose of each column.",
}
SENSITIVE_TEXT = re.compile(
    r"@|[/\\]|\.csv\b|https?:|www\.|\d|[=<>]|"
    r"\b(?:пароль|логин|почта|паспорт|фио|адрес|инн|снилс|e-?mail|ssn|login|phone)\b",
    re.IGNORECASE,
)
FINDINGS = {
    "header",
    "empty",
    "space",
    "token",
    "service",
    "missing",
    "highMissing",
    "emptyColumn",
    "emptyRows",
    "constant",
    "candidateKey",
    "identifier",
    "spaces",
    "invisible",
    "case",
    "short",
    "long",
    "negative",
    "zero",
    "mixed",
    "mixedFormat",
    "invalid",
    "ambiguous",
    "units",
    "timezone",
    "precision",
    "rare",
    "dominant",
    "leading",
    "outlier",
    "rule",
    "exact",
    "normalized",
    "key",
    "conflict",
    "missingKey",
}
MODES = {"exact", "normalized", "key", "conflict"}
STATISTICS = ("mean", "median", "std", "q1", "q3", "iqr")


def normal(text):
    return unicodedata.normalize("NFKC", text).strip()


def names_pattern(names):
    names = sorted((s for s in names if s and len(s) <= 2000), key=len, reverse=True)
    if not names:
        return None
    return re.compile(r"(?<!\w)(?:" + "|".join(map(re.escape, names)) + r")(?!\w)", re.IGNORECASE)


def risky(text, aliases, names):
    if any(unicodedata.category(c) in {"Cf", "Cs", "Cc"} and c != "\n" for c in text):
        return True
    if private(text) or set(ALIAS.findall(text)) - aliases:
        return True
    plain = ALIAS.sub(" ", text)
    return bool(SENSITIVE_TEXT.search(plain) or (names and names.search(plain)))


def cell_matches(path, texts, limit_span=None):
    """Return matching excerpts of the input texts, never values from the file.

    Check bounded phrases in batches. This supplements, but cannot replace, manual
    review for personal information in free text or paraphrases.
    """
    lookup = {}
    for index, raw in enumerate(texts):
        # Preserve offsets, including when an alias precedes the ranking limit.
        text = ALIAS.sub(lambda m: " " * len(m[0]), raw)
        spans = list(re.finditer(r"\w+", text))
        for i, word in enumerate(spans):
            ends = spans[i : i + 8]
            if not i and len(spans) > 8:
                ends.append(spans[-1])
            for end in ends:
                if index == 0 and word is end and word.span() == limit_span:
                    continue
                fragment = text[word.start() : end.end()]
                key = unicodedata.normalize("NFKD", fragment.lower())
                lookup.setdefault(key, {})[index] = fragment
    if not lookup:
        return {}
    candidates = pa.array(list(lookup))
    sources = list(lookup.values())
    matched = {}
    with pq.ParquetFile(path) as file:
        for batch in file.iter_batches(batch_size=BATCH_ROWS, use_threads=False):
            for col in batch.columns:
                values = pc.utf8_normalize(pc.utf8_lower(pc.utf8_trim_whitespace(col)), form="NFKD")
                for pos in pc.unique(pc.index_in(values, value_set=candidates)).to_pylist():
                    if pos is not None:
                        matched.update(sources[pos])
                        # The question itself blocks sending. Extra matches in
                        # optional descriptions can no longer change this.
                        if 0 in matched:
                            return matched
    return matched


class Counts:
    """Suppress cells and complements of 1–4, including secondary disclosure.

    For each bundle (counts, bases and all parts of a partition), track signed
    subset sums. Reject the entire bundle if adding it would reveal a count of
    1–4 by subtraction. On overflow, withhold additional metrics, never sample.
    """

    def __init__(self, total):
        self.total = total
        self.sums = {0, total, -total}
        self.hidden = False

    def allow(self, *values):
        sums = self.sums
        for n in values:
            if not isinstance(n, int) or n < 0:
                self.hidden = True
                return False
            if n == 0:
                continue
            if any(n + k in sums or n - k in sums for k in range(1, 5)):
                self.hidden = True
                return False
            # The table denominator is shared. Equal-sized subgroups, on the
            # other hand, can be separate parts of the very same partition.
            if n != self.total:
                sums = sums | {v + n for v in sums} | {v - n for v in sums}
                if len(sums) > 8192:
                    self.hidden = True
                    return False
        self.sums = sums
        return True


class Projection:
    def __init__(self, data, fields, body):
        self.groups = set(body.groups)
        self.rows = data["rows"]
        self.selected = {int(f["columnId"][1:]) for f in fields}
        self.whole = len(self.selected) == len(data["columns"])
        self.protected = set(data["sensitiveColumns"]) | {
            int(f["columnId"][1:])
            for f in fields
            if "identifier" in (f["suggestion"], f["card"]["semantic"])
        }
        self.counts = Counts(self.rows)
        self.facts = []
        self.warnings = set()
        self.operations = set()
        if "size" in self.groups:
            if self.counts.allow(self.rows):
                self.add("rows", self.rows)
            if self.whole:
                self.add("columns", len(fields))

    def add(self, metric, value, total=None, i=None, **extra):
        if len(self.facts) >= 100:
            self.warnings.add("truncated")
            return
        fact = {"id": f"f{len(self.facts) + 1}", "metric": metric, "value": value, **extra}
        if i is not None:
            fact["column"] = alias(i)
        if total is not None:
            fact["total"] = total
            if total:
                fact["percent"] = round(100 * value / total, 4)
        self.facts.append(fact)

    def ratio(self, key, value, total, i=None, **extra):
        if self.counts.allow(value, total, total - value):
            self.add(key, value, total, i, **extra)
            return True
        return False

    def stats(self, profile, i, prefix=""):
        stats = profile.get("stats")
        if not stats:
            return
        if (
            i in self.protected
            or profile["role"] != "number"
            or stats["n"] < 5
            or profile["distinct"] < 5
            or stats["min"] == stats["max"]
            or not self.counts.allow(stats["n"], self.rows - stats["n"])
        ):
            self.warnings.add("withheldStats")
            return
        for key in STATISTICS:
            value = stats.get(key)
            if value is not None and math.isfinite(value):
                # Do not expose a quantile when either tail represents a small group.
                if (
                    value in (stats["min"], stats["max"])
                    or (key == "median" and stats["n"] < 10)
                    or (key in {"q1", "q3", "iqr"} and stats["n"] < 20)
                ):
                    self.warnings.add("withheldStats")
                else:
                    self.add(prefix + key, value, i=i)

    def audit(self, run, focus):
        need = self.groups & {"missing", "quality", "statistics", "duplicates"}
        if not run:
            if need:
                self.warnings.add("noAudit")
            return None
        if "missing" in need and self.whole:
            self.ratio("complete_rows", run["missing"]["complete"], self.rows)
        if "duplicates" in need:
            if self.whole:
                for m in run["matches"]:
                    n = self.rows - m["excluded"]
                    if m["mode"] in MODES and self.counts.allow(
                        n,
                        m["participants"],
                        m["groups"],
                        m["repeats"],
                        n - m["participants"],
                        m["excluded"],
                    ):
                        self.add("duplicate_participants", m["participants"], n, code=m["mode"])
                        self.add("duplicate_repeats", m["repeats"], n, code=m["mode"])
                        self.add("duplicate_groups", m["groups"], code=m["mode"])
                if not run["matches"]:
                    self.warnings.add("noDuplicatesCheck")
            else:
                self.warnings.add("subset")
        for i in sorted(self.selected):
            p = run["profiles"][i]
            if "missing" in need:
                self.ratio("missing", p["missing"], self.rows, i)
            if "quality" in need:
                self.ratio("distinct", p["distinct"], p["filled"], i)
            if "statistics" in need:
                self.stats(p, i)
        finding = None
        included = []
        for f in run["findings"]:
            code = f["code"]
            if code not in FINDINGS or not set(f["columns"]).issubset(self.selected):
                continue
            group = (
                "duplicates"
                if code in MODES | {"missingKey"}
                else "missing"
                if code
                in {
                    "empty",
                    "space",
                    "token",
                    "service",
                    "missing",
                    "highMissing",
                    "emptyColumn",
                    "emptyRows",
                }
                else "quality"
            )
            if group not in need or (group == "duplicates" and not self.whole):
                continue
            if not self.counts.allow(f["count"], f["total"], f["total"] - f["count"]):
                continue
            if focus == f["id"]:
                finding = code
            if group == "quality":
                included.append(f)
                if code != "header":
                    self.add("issue_rows", f["count"], f["total"], f["columns"][0], code=code)
        for key, allowed in (
            ("severity", {"error", "warning", "observation"}),
            ("status", {"review", "accepted", "deferred", "confirmed"}),
        ):
            values = Counter(f[key] for f in included if f.get(key) in allowed)
            if values and self.counts.allow(len(included), *values.values()):
                for label, count in sorted(values.items()):
                    self.add("shared_issues_by_" + key, count, len(included), code=label)
        return finding

    def answer(self, entry):
        if "answer" not in self.groups:
            return
        spec, result = entry["spec"], entry["result"]
        if not result:
            raise Problem("invalid")
        measure = spec["measure"]
        i = int(measure[1:]) if measure else None
        fields = [spec["group"], measure, *(f["column"] for f in spec["filters"])]
        if any(int(f[1:]) not in self.selected for f in fields if f):
            self.warnings.add("answerSubset")
            return
        metric = spec["metric"]
        # Never pass filters, group labels, dates, source SQL or extrema.
        if i in self.protected or metric in ("min", "max", "rows") or result["precisionWarning"]:
            self.warnings.add("withheldStats")
            return
        may_share = self.counts.allow(result["matched"], result["valid"])
        if not may_share:
            return

        def append(row, group=None):
            value = row["value"]
            n = row["valid"]
            if value is None or n < (10 if metric == "median" else 5):
                self.warnings.add("withheldStats")
                return
            if metric not in ("distinct", "count") and row["distinct"] < 5:
                self.warnings.add("withheldStats")
                return
            if metric == "distinct" and not self.counts.allow(value):
                return
            self.add("answer_" + metric, value, i=i, **({"group": group} if group else {}))

        groups = result["groups"]
        # Share a partition only as a whole. Omitting its total alone is not enough.
        if groups and (
            len(groups) != result["groupCount"]
            or not self.counts.allow(*(v for g in groups for v in (g["count"], g["valid"])))
        ):
            self.warnings.add("withheldGroups")
            groups = []
        if not groups:
            append(result)
        else:
            for idx, g in enumerate(groups, 1):
                append(g, f"group_{idx:02d}")

    def study(self, runs):
        found = False
        for run in runs:
            r = run["result"]
            field = r.get("columnId")
            if not field or int(field[1:]) not in self.selected:
                continue
            i = int(field[1:])
            if run["kind"] == "preview" and "comparison" in self.groups:
                self.operations.add("trim_text")
                if self.counts.allow(r["changedRows"], r["changedCells"], r["newEmpty"], self.rows):
                    self.add("preview_changed_rows", r["changedRows"], self.rows, i)
                    self.add("preview_changed_cells", r["changedCells"], i=i)
            if run["kind"] != "counts" or "counts" not in self.groups:
                continue
            found = True
            groups = [("group_" + chr(65 + j), c["count"]) for j, c in enumerate(r["categories"])]
            groups.extend([("other", r["other"]), ("missing", r["missing"])])
            if not self.counts.allow(r["total"], r["excluded"], *(k for _, k in groups)):
                continue
            method = ("trim" if r["trim"] else "raw") + ("_unique" if r["deduplicate"] else "_all")
            for label, count in groups:
                if count:
                    self.add("category_rows", count, r["total"], i, group=label, code=method)
        if "counts" in self.groups and not found:
            self.warnings.add("noCounts")

    def compare(self, context, data, before, after):
        left = context.catalog.dataset(data["projectId"], data["id"], before)
        right = context.catalog.dataset(data["projectId"], data["id"], after)
        if left["versionId"] == right["versionId"]:
            raise Problem("invalid")
        if left["sourceVersionId"] != right["sourceVersionId"]:
            # Row numbers identify different records across full CSV uploads.
            self.warnings.add("noComparison")
            return
        with context.catalog.connection() as db:
            for a, b in ((left, right), (right, left)):
                if a["versionId"] == b["parentId"]:
                    raw = db.execute(
                        "SELECT info FROM table_versions WHERE dataset=? AND versionId=?",
                        (data["id"], b["versionId"]),
                    ).fetchone()[0]
                    self.operations.update(
                        op["kind"]
                        for op in json.loads(raw)["actions"]
                        if op["kind"] in {"trim_text", "rename_column"}
                        and int(op["columnId"][1:]) in self.selected
                    )
        summary = difference(
            context.catalog.snapshot(left),
            context.catalog.snapshot(right),
            left["columns"],
            right["columns"],
            limit=0,
            fields=sorted(self.selected),
        )
        if self.counts.allow(
            summary["changedRows"],
            summary["changedCells"],
            self.rows,
            *(c["changedCells"] for c in summary["columns"]),
        ):
            self.add("changed_rows", summary["changedRows"], self.rows)
            self.add("changed_cells", summary["changedCells"])
        old, new = context.audit(left), context.audit(right)
        if not old or not new or old["settings"] != new["settings"]:
            self.warnings.add("unmatched")
            return
        self.protected.update(left["sensitiveColumns"], right["sensitiveColumns"])
        if self.whole:
            a = next((m for m in old["matches"] if m["mode"] == "exact"), None)
            b = next((m for m in new["matches"] if m["mode"] == "exact"), None)
            if (
                a
                and b
                and self.counts.allow(
                    a["repeats"],
                    b["repeats"],
                    abs(a["repeats"] - b["repeats"]),
                    a["participants"],
                    b["participants"],
                    a["groups"],
                    b["groups"],
                    self.rows,
                )
            ):
                self.add("before_repeats", a["repeats"], self.rows)
                self.add("after_repeats", b["repeats"], self.rows)
        for c in summary["columns"]:
            i = int(c["columnId"][1:])
            a, b = old["profiles"][i], new["profiles"][i]
            if self.counts.allow(
                a["missing"], b["missing"], abs(a["missing"] - b["missing"]), self.rows
            ):
                self.add("before_missing", a["missing"], self.rows, i)
                self.add("after_missing", b["missing"], self.rows, i)
            if (
                "statistics" in self.groups
                and c["changedCells"]
                and self.counts.allow(c["changedCells"])
            ):
                self.stats(a, i, "before_")
                self.stats(b, i, "after_")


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
        scan = question[:limit.start(1)] + " " + question[limit.end(1):] if limit else question
        unsafe = not dictionary and (
            not question or risky(scan, aliases, forbidden) or private(question)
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
            matches = cell_matches(self.catalog.snapshot(data), text, limit.span(1) if limit else None)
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
        if entry["result"] or entry["source"] not in {"report", "dictionary_ai", "ai", "auto", "review"}:
            raise Problem("preview_stale", 409)
        if body.question != entry["question"]:
            raise Problem("invalid")
        structure = entry["source"] == "dictionary_ai" or asks_grain(entry["question"])
        if entry["source"] in {"auto", "review"} and not structure and find_ranking(data, body.question):
            # Old drafts can be reopened and completed without sending anything.
            return {"blocked": True, "localRanking": True, "warnings": [], "replacement": None,
                    "payload": {"question": "", "columns": [], "facts": [], "task": "analysis"}}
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
                    r"|(?:one|a single)\s+(?=row\b|record\b))", "", question, flags=re.I,
                )
            term = result["matchedText"]
            names = data["columns"]
            column = rank_field(names, term) or field_for_term(names, term)
            if column:
                # Only change the actual collision. In particular, keep the rest
                # of the requested operation and any other filter terms intact.
                question = re.sub(r"(?<!\w)" + re.escape(term) + r"(?!\w)",
                                  alias(int(column[1:])), question, flags=re.I)
            if question != body.question:
                result = self.build(data, body.model_copy(update={"question": question}), report=True)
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
                        title, re.I,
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
                        "metric": s["metric"], "period": s["period"],
                        "filtered": bool(s["filters"]), **refs,
                    }
        return result

    def build(self, data, body: ContextRequest, *, report=False):
        with self.catalog.connection() as db:
            require_current(db, data, None)
        if not body.question.strip():
            raise Problem("invalid")
        if len(set(body.groups)) != len(body.groups):
            raise Problem("invalid")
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
            if entry:
                projection.answer(entry)
                if any(f["metric"].startswith("answer_") for f in payload["facts"]):
                    spec = entry["spec"]
                    payload["calculation"] = {
                        "metric": spec["metric"],
                        "period": spec["period"],
                        "filtered": bool(spec["filters"]),
                        **{
                            key: alias(int(spec[key][1:]))
                            for key in ("measure", "group")
                            if spec[key]
                        },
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
        return {
            "payload": payload,
            "blocked": not question,
            "warnings": sorted(warnings),
            "replacement": replacement,
            **({"matchedText": matched_text} if matched_text else {}),
        }
