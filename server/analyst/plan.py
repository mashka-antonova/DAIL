"""Reviewed project context and validated tool calls. No provider or file tools."""

import json
import re
from decimal import Decimal
from pathlib import Path
from typing import Literal

from pydantic import ValidationError

from server.analyst.sql.sandbox import SQL_GUIDE
from server.assistant.reply import unique
from server.codex.policy import Unavailable, require
from server.core.contracts import Strict
from server.core.errors import Problem
from server.core.privacy import private
from server.projects.dictionary import SAMPLE
from server.projects.import_csv import read_page

SKILLS = Path(__file__).with_name("skills")
GUIDE = (
    "\n\n".join(
        (SKILLS / name).read_text(encoding="utf-8").strip()
        for name in ("research.md", "evidence.md")
    )
    + "\n\n"
    + SQL_GUIDE
)
DEEP_GUIDE = GUIDE + "\n\n" + (SKILLS / "deep.md").read_text(encoding="utf-8").strip()
METRIC_GUIDE = (SKILLS / "metrics.md").read_text(encoding="utf-8").strip()
HIDDEN = "•••"
MAX_PROMPT_BYTES = 128000
RESULT_BYTES = 32000
CONTACT = re.compile(r"[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\+?\d[\s()-]*){11,}", re.I)
REFERENCE = re.compile(r"\[\[([1-9]\d?):([1-9]\d{0,2}):([1-9]\d?)\]\]")


class Calculation(Strict):
    title: str
    reason: str
    sql: str
    chart: Literal["bar", "line", "table", "kpi"]


class AnalystDecision(Strict):
    kind: Literal["query", "answer", "clarify"]
    queries: list[Calculation]
    method: str
    answer: str
    limitations: list[str]
    next: list[str]
    memory: str


class Hypothesis(Strict):
    title: str
    status: Literal["supported", "contradicted", "insufficient"]
    explanation: str
    limitation: str


class Recommendation(Strict):
    action: str
    basis: str
    risk: str
    metric: str


class DeepDecision(AnalystDecision):
    overview: int
    hypotheses: list[Hypothesis]
    recommendations: list[Recommendation]


SCHEMA = AnalystDecision.model_json_schema()
DEEP_SCHEMA = DeepDecision.model_json_schema()


def decision_schema(depth, rules):
    schema = DEEP_SCHEMA if depth == "deep" else SCHEMA
    if not rules:
        return schema
    return {
        **schema,
        "properties": {**schema["properties"], "formulaConflict": {"type": "string"}},
        "required": [*schema["required"], "formulaConflict"],
    }


def guide(context):
    base = DEEP_GUIDE if context.get("depth") == "deep" else GUIDE
    return base + "\n\n" + METRIC_GUIDE if context.get("businessMetrics") else base


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def shared(value):
    if not isinstance(value, str):
        return value
    return HIDDEN if private(value) or CONTACT.search(value) else value


def verified_keys(context, data, fields):
    """Only proofs for this immutable version, never key values or hidden columns."""
    with context.catalog.connection() as db:
        row = db.execute(
            """SELECT json_extract(result,'$.grain.keys') FROM questions
               WHERE dataset=? AND versionId=? AND json_type(result,'$.grain.keys')='array'
               ORDER BY time DESC, rowid DESC LIMIT 1""",
            (data["id"], data["versionId"]),
        ).fetchone()
    return (
        [key for key in json.loads(row[0]) if key and all(c in fields for c in key)][:16]
        if row
        else []
    )


def project_context(context, sources, focus):
    tables, hidden = [], {}
    for i, data in enumerate(sources, 1):
        key = f"t{i}"
        hidden[key] = set()
        audit = context.audit(data)
        # Without an audit we infer field types from the first 256 rows.
        # Reuse that read, keeping the smaller example window for consent.
        records = read_page(context.catalog.snapshot(data), 0, 64 if audit else SAMPLE)
        dictionary = context.dictionary.get(data, audit, sample=records)
        examples = records[:64]
        fields = {}
        for j, field in enumerate(dictionary["fields"]):
            cid = field["columnId"]
            if field["sensitive"] or shared(field["name"]) == HIDDEN:
                hidden[key].add(cid)
                continue
            card = field["card"]
            col = {"name": field["name"][:128], "type": field["type"]}
            if card["share"]:
                for k in ("description", "unit", "semantic", "role"):
                    if card[k] and card[k] != "unknown" and shared(card[k]) != HIDDEN:
                        col[k] = card[k]
            if audit:
                profile = audit["profiles"][j]
                col.update(missing=profile["missing"], distinct=profile["distinct"])
                if profile["missing"] != profile["empty"] + profile["space"]:
                    col["blank"] = profile["empty"] + profile["space"]
            # Representative labels help map "in Moscow" to the actual field/value.
            # Do not include an example of every unique identifier or unbounded text.
            if field["suggestion"] != "identifier" and card["semantic"] != "identifier":
                values = list(dict.fromkeys(r[j] for r in examples if r[j].strip()))
                if len(values) <= 16 or len(values) < len(examples) // 2:
                    sample = [v for v in values if len(v) <= 60 and shared(v) != HIDDEN][:5]
                    if sample:
                        col["examples"] = sample
            fields[cid] = col
        tables.append(
            {
                "table": key,
                "name": shared(data["name"]),
                "version": data["versionId"],
                "focus": data["id"] == focus,
                "rows": data["rows"],
                "columns": fields,
                "typesFrom": "audit" if audit else "sample",
                "verifiedKeys": verified_keys(context, data, fields),
            }
        )
    return tables, hidden


def fit_examples(context):
    """Reserve room for results before approval. Never drop tables or fields."""
    # Apply the same deterministic limit before sealing and before sending.
    # Work retains this reduced context, so later turns never regain examples
    # omitted from the preview.
    budget = MAX_PROMPT_BYTES - RESULT_BYTES - 8000 - len(guide(context).encode())
    for limit in (3, 2, 1, 0):
        if len(encode(context).encode()) <= budget:
            return
        context["exampleLimit"] = limit
        for table in context["tables"]:
            for col in table["columns"].values():
                if limit and "examples" in col:
                    col["examples"] = col["examples"][:limit]
                elif not limit:
                    col.pop("examples", None)


def evidence(queries, budget=RESULT_BYTES):
    results = []
    for i, q in enumerate(queries, 1):
        item = {
            "query": i,
            "sql": q["sql"],
            "columns": q["columns"],
            "error": q["error"],
            "truncated": q["truncated"],
            "rows": [],
        }
        if q.get("derivedFrom"):
            item.update(derivedFrom=q["derivedFrom"], method=q["reason"])
        # Preserve indices even if a cell must be withheld.
        remaining = budget // len(queries)
        for row in q["rows"]:
            values = [shared(v) for v in row]
            remaining -= len(encode(values).encode()) + 1
            if remaining < 0:
                item["truncated"] = True
                break
            item["rows"].append(values)
        results.append(item)
    return results


def prompt(context, message):
    instructions = guide(context)
    payload = {
        **context,
        "call": message["calls"] + 1,
        "allowance": message["limit"],
        "results": evidence(message["queries"]),
        "relationships": message["links"],
    }
    if context.get("depth") == "deep" and message["queries"]:
        payload["tests"] = [q["reason"] for q in message["queries"]]
    text = instructions + "\nDATA\n" + encode(payload)
    # Large schemas or several long queries can leave less than 32 KB for
    # result rows. Keep their original indices and mark any omitted suffix.
    if len(text.encode()) > MAX_PROMPT_BYTES and message["queries"]:
        payload["results"] = evidence(message["queries"], 0)
        available = (
            MAX_PROMPT_BYTES - len(instructions.encode()) - len(encode(payload).encode()) - 64
        )
        payload["results"] = evidence(message["queries"], max(0, available))
        text = instructions + "\nDATA\n" + encode(payload)
        if any(q["rows"] for q in message["queries"]) and not any(
            r["rows"] for r in payload["results"]
        ):
            raise Problem("size_limit")
    if len(text.encode()) > MAX_PROMPT_BYTES:
        raise Problem("size_limit")
    return text, payload["results"]


def read_decision(raw, results, depth="quick", *, rules=False):
    try:
        require(isinstance(raw, str) and len(raw.encode()) <= 48000, "invalid_reply")
        cls = DeepDecision if depth == "deep" else AnalystDecision
        value = json.loads(raw, object_pairs_hook=unique)
        require(isinstance(value, dict), "invalid_reply")
        if rules:
            conflict = value.pop("formulaConflict", None)
            require(isinstance(conflict, str) and len(conflict) <= 1200, "invalid_reply")
            if conflict.strip():
                # Never run a proposed alternative in the turn that flags the conflict.
                value = dict(
                    kind="clarify",
                    answer=conflict,
                    method="",
                    queries=[],
                    limitations=[],
                    next=[],
                    memory="",
                )
                cls = AnalystDecision
        d = cls.model_validate(value)
        require(
            len(d.answer) <= 5000
            and len(d.method) <= 1500
            and len(d.memory) <= 600
            and len(d.limitations) <= 8
            and len(d.next) <= 5,
            "invalid_reply",
        )
        texts = [d.method, d.answer, d.memory, *d.limitations, *d.next]
        if isinstance(d, DeepDecision):
            if d.kind == "answer":
                require(
                    1 <= len(d.hypotheses) <= 6
                    and 1 <= len(d.recommendations) <= 3
                    and d.method.strip(),
                    "invalid_reply",
                )
                for block in [*d.hypotheses, *d.recommendations]:
                    for text in block.model_dump().values():
                        require(text.strip() and len(text) <= 1500, "invalid_reply")
                        texts.append(text)
            else:
                require(not d.hypotheses and not d.recommendations, "invalid_reply")
        for text in texts:
            require(
                len(text) <= 5000 and not re.search(r"[\x00-\x08]|https?://", text, re.I),
                "invalid_reply",
            )
        if d.kind == "query":
            require(1 <= len(d.queries) <= 4, "invalid_reply")
            for q in d.queries:
                require(
                    q.sql.strip()
                    and len(q.sql) <= 6000
                    and len(q.title) <= 180
                    and len(q.reason) <= 800,
                    "invalid_reply",
                )
        else:
            require(not d.queries and d.answer.strip(), "invalid_reply")
            if d.kind == "answer":
                require(any(not r["error"] for r in results), "unverified")
        return d
    except (ValueError, TypeError, RecursionError, ValidationError) as exc:
        raise Unavailable("invalid_reply") from exc


def uncited_number(text):
    # Ignore list numbering, field aliases and ranking instructions, but flag
    # literal amounts even when the answer also cites an unrelated cell.
    plain = REFERENCE.sub(" ", text)
    plain = re.sub(r"(?m)^\s*\d{1,2}[.)]\s+", " ", plain)
    plain = re.sub(r"(?i)\b(?:top|топ)[ -]?\d{1,3}\b", " ", plain)
    return bool(re.search(r"(?<!\w)\d", plain))


def render(decision, results, lang):
    """The model addresses cells, DAIL verifies them and substitutes their values."""
    cited = set()

    def insert(match):
        i, row, col = (int(s) - 1 for s in match.groups())
        try:
            item = results[i]
            value = item["rows"][row][col]
        except IndexError as exc:
            raise Unavailable("unverified") from exc
        require(not item["error"] and value is not None and value != HIDDEN, "unverified")
        cited.add(i)
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            text = format(Decimal(str(value)), ",f")
            if "." in text:
                text = text.rstrip("0").rstrip(".")
            return text.replace(",", "\u00a0").replace(".", ",") if lang == "ru" else text
        return str(value)

    def format_text(text):
        plain = REFERENCE.sub("", text)
        require("[[" not in plain and "]]" not in plain, "unverified")
        return REFERENCE.sub(insert, text.strip())

    def metric(text, query):
        # A query may include several metrics, e.g. visits and conversion.
        # For a summary chart, prefer the actual cited numeric measure.
        for ref in REFERENCE.finditer(text):
            source, row, column = map(int, ref.groups())
            if source == query and type(results[source - 1]["rows"][row - 1][column - 1]) in (
                int,
                float,
            ):
                return column
        return 0

    answer = format_text(decision.answer)
    if decision.kind == "answer" and any(r["rows"] for r in results):
        require(cited, "unverified")
    report = {
        "answer": answer,
        "method": format_text(decision.method),
        "limitations": [format_text(v) for v in decision.limitations if v.strip()],
        "next": [format_text(v) for v in decision.next if v.strip()],
    }
    prose = [decision.answer, decision.method, *decision.limitations]
    if isinstance(decision, DeepDecision) and decision.kind == "answer":
        usable = [i for i, item in enumerate(results, 1) if item["rows"] and not item["error"]]
        report["overview"] = (
            decision.overview if decision.overview in usable else next(iter(usable), 0)
        )
        report["overviewColumn"] = metric(decision.answer, report["overview"])
        report["hypotheses"] = []
        report["recommendations"] = []
        for block in [*decision.hypotheses, *decision.recommendations]:
            # Derive drill-down targets from the same validated references
            # used in the text. No free-form model-provided IDs or URLs.
            raw = block.model_dump()
            prose.extend(raw.values())
            entry = {k: format_text(v) for k, v in raw.items()}
            if isinstance(block, Hypothesis):
                refs = [int(m[1]) for m in REFERENCE.finditer(block.explanation)]
                require(refs or block.status == "insufficient", "unverified")
                entry["queries"] = list(dict.fromkeys(refs))
                entry["column"] = metric(block.explanation, refs[0]) if refs else 0
                report["hypotheses"].append(entry)
            else:
                require(not usable or REFERENCE.search(block.basis), "unverified")
                report["recommendations"].append(entry)
    report["unverifiedNumbers"] = decision.kind == "answer" and any(
        uncited_number(v) for v in prose
    )
    return report
