"""Only complete, shareable rules enter the approved context. Never send local IDs."""

from server.analyst.plan import HIDDEN, encode, shared
from server.tools.calculation.model import MetricSpec


def for_prompt(metrics, sources, tables):
    by_id = {source["id"]: table for source, table in zip(sources, tables, strict=True)}
    rules = []
    for metric in metrics:
        if not metric["share"]:
            continue
        table = by_id[metric["datasetId"]]
        spec = MetricSpec.model_validate(metric["spec"])
        if not spec.fields().issubset(table["columns"]):
            continue
        # The analyst's SQL view maps empty and whitespace-only cells to NULL.
        # It cannot reproduce a literal comparison with an exact blank string.
        if any(f.op in ("eq", "ne") and not f.value.strip() for f in spec.filters):
            continue
        texts = [
            metric["name"],
            metric["unit"],
            metric["description"],
            spec.match,
            *(f.value for f in spec.filters),
        ]
        if any(shared(text) == HIDDEN for text in texts):
            continue
        rules.append(
            {
                "table": table["table"],
                **{k: metric[k] for k in ("name", "revision", "description", "unit", "spec")},
            }
        )
    return rules


def memory_boundary(db, thread, rules):
    """Keep earlier SQL, answers and agreements local once the rule set changes."""
    if not thread:
        return 0
    row = db.execute(
        """SELECT rowid FROM analyst_messages WHERE dialogId=?
           AND coalesce(json_extract(body,'$.businessMetrics'),'[]')<>?
           ORDER BY rowid DESC LIMIT 1""",
        (thread, encode(rules)),
    ).fetchone()
    return row[0] if row else 0
