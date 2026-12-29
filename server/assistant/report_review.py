"""A single evidence-driven decision between the first calculation and the answer."""

import json
from typing import Literal

from pydantic import ValidationError

from server.analysis.checks import validate_checks
from server.assistant.interpretation import INSTRUCTIONS
from server.assistant.query_advice import Suggested
from server.assistant.reply import unique
from server.assistant.report_agent import Check, read_report
from server.codex.policy import Unavailable, require
from server.core.contracts import Strict
from server.core.errors import Problem
from server.projects.dictionary import alias


class Review(Strict):
    kind: Literal["answer", "deepen"]
    answer: str
    limitation: str
    reason: str
    checks: list[Check]
    calculations: list[Suggested]


REVIEW_GUIDE = (
    """Review DAIL's calculated facts. Prefer to FINISH NOW: use kind=answer when these
facts answer the question. Then reason="", checks=[], calculations=[] and follow the answer rules.
Use kind=deepen only if an observed fact leaves a material, testable uncertainty in this answer.
Then answer="", limitation="". In reason cite a specific observed calculation via [[f...]] and
briefly explain in lang why the chosen additional check could change the conclusion. No raw digits.
Pick ONE focused follow-up, at most two operations total, within remaining capacities. Do not repeat.
Example: when assessing reliability and the measure has meaningful missingness, test whether the
missing rate differs by a relevant categorical field. Choose the most informative category yourself.
Use missing_by with columns=[measure id, category id]. Each group's denominator is its own row count.
Other checks: coverage [field], uniqueness [one to three fields], duplicates [] for exact copies.
Checks cover the entire table. Use only supplied IDs, avoid identifiers, sensitive or continuous groups.
Other calculations: choose count (measure=null), distinct, avg, sum or median, with a relevant
group or null, period=none unless grouping by date, limit up to ten, filters only empty/filled.
No tools, edits, raw data or SQL. Do not pursue unrelated observations. There is no further loop.
Rules for a finished answer and all references:
"""
    + INSTRUCTIONS
)
REVIEW_SCHEMA = Review.model_json_schema()
REVIEW_SCHEMA["description"] = REVIEW_GUIDE


def steps(spec, result):
    if result.get("checksOnly") or "grain" in result:
        return []
    return [{"spec": spec, "result": result}, *result["report"]["more"]]


def measure_key(spec):
    # Changing presentation or filter order does not justify another turn.
    conditions = frozenset((f["column"], f["op"], f["value"]) for f in spec["filters"])
    return spec["metric"], spec["measure"], spec["group"], spec["period"], conditions


def capacities(payload, spec, result):
    filtered = payload.get("previous", {}).get("filtered")
    return {
        "checks": 0 if filtered else min(2, 4 - len(result.get("checks", []))),
        "calculations": 0 if "grain" in result else min(2, 4 - len(steps(spec, result))),
    }


def review_prompt(evidence, report):
    remaining = capacities(evidence.payload, *report)
    if not any(remaining.values()):
        return None
    return evidence.prompt(REVIEW_GUIDE, remaining=remaining)


def read_review(raw, evidence, data, report):
    require(isinstance(raw, str) and len(raw.encode()) <= 32768, "invalid_reply")
    try:
        decision = Review.model_validate(json.loads(raw, object_pairs_hook=unique))
        if decision.kind == "answer":
            require(
                not (decision.reason or decision.checks or decision.calculations), "invalid_reply"
            )
            answer = decision.model_dump_json(include={"answer", "limitation"})
            return None, evidence.read(answer)

        remaining = capacities(evidence.payload, *report)
        require(
            not decision.answer
            and not decision.limitation
            and decision.reason.strip()
            and len(decision.checks) <= remaining["checks"]
            and len(decision.calculations) <= remaining["calculations"]
            and 1 <= len(decision.checks) + len(decision.calculations) <= 2,
            "invalid_reply",
        )
        rationale = evidence.read(json.dumps({"answer": decision.reason, "limitation": ""}))
        require(
            all(
                m.metric not in ("min", "max", "rows") and m.limit <= 10
                for m in decision.calculations
            ),
            "invalid_reply",
        )
        # Use the same column, filter and operation validation as the first plan.
        spec, result = report
        plan = read_report(
            json.dumps(
                {
                    "kind": "structure" if "grain" in result else "metrics",
                    "explanation": "Follow-up",
                    "limitation": "",
                    "evidence": [],
                    "descriptions": [],
                    **decision.model_dump(include={"checks", "calculations"}),
                }
            ),
            evidence.payload,
            data,
            True,
        )
        previous = [{"kind": c["kind"], "columns": c["columns"]} for c in result.get("checks", [])]
        validate_checks(data, previous + plan["checks"])
        for check in plan["checks"]:
            if check["kind"] == "missing_by":
                target = check["columns"][0]
                require(
                    any(
                        f["metric"] == "missing"
                        and f["value"] > 0
                        and f["columns"] == [alias(int(target[1:]))]
                        for f in evidence.facts
                    ),
                    "unverified",
                )
        initial = steps(spec, result)
        prior = {measure_key(step["spec"]) for step in initial}
        for new in plan.get("specs", []):
            key = measure_key(new)
            require(key not in prior, "invalid_reply")
            prior.add(key)
        return plan, {
            "reason": rationale["answer"],
            "fromCheck": len(previous),
            "fromStep": len(initial),
        }
    except (ValidationError, ValueError, RecursionError, Problem) as exc:
        raise Unavailable("invalid_reply") from exc


def extend_report(questions, control, report, plan, decision, evidence):
    """Run only the new operations. Do not put an intermediate result in history."""
    spec, result = report
    if "grain" in result:
        # The grain profile was already computed. Only the requested checks are new.
        plan = {
            "kind": "metrics",
            "specs": [],
            "checks": plan["checks"],
            "explanation": "",
            "limitation": "",
        }
    other_spec, extra = questions.report(control, plan)
    control.check(True)
    additional = steps(other_spec, extra)
    original = steps(spec, result)
    keys = [measure_key(item["spec"]) for item in original + additional]
    require(len(keys) == len(set(keys)), "invalid_reply")
    checks = extra.get("checks", [])
    if additional and not original:
        # Promote the first real measurement above a checks-only placeholder.
        spec = other_spec
        extra["checks"] = result.get("checks", []) + checks
        extra["report"]["explanation"] = result["report"]["explanation"]
        extra["report"]["limitation"] = result["report"]["limitation"]
        result.clear()
        result.update(extra)
    else:
        if additional:
            result["report"]["more"].extend(additional)
        if checks:
            result.setdefault("checks", []).extend(checks)
    result["deepening"] = decision
    offset = len(evidence.facts)
    # This is the same projection (including its small-group ledger) as turn two.
    for item in checks:
        evidence.check(item, evidence.projection)
    for i, step in enumerate(additional, len(original) + 1):
        evidence.calculation(step["spec"], step["result"], evidence.projection, i)
    return (spec, result), offset
