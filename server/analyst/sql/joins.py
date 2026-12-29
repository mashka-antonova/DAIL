"""Check join sizes and reject aggregates inflated by repeated rows."""

from collections.abc import Callable

import duckdb

from server.analyst.sql.lineage import MEASURE_FUNCTIONS, measure_sources
from server.analyst.sql.plan import Join, QueryPlan, require

MAX_JOIN_ROWS = 2_000_000
_NO_MATCH = "No matching keys. Check the relationship and use compatible ids or separate queries."
_TOO_MANY = "Join exceeds two million rows. Choose more specific keys."
_MULTIPLIED = (
    "Join duplicates measures. Avoid SUM or AVG across repeated matches. "
    "Calculate separate aggregates by source table instead."
)


def _link(db: duckdb.DuckDBPyConnection, join: Join, hidden: dict[str, set[str]]) -> dict:
    require(
        join.left_key not in hidden.get(join.left, ())
        and join.right_key not in hidden.get(join.right, ()),
        "A hidden column cannot be used as a join key.",
    )
    # Only unique-key histograms meet here. No cross-table user rows are
    # materialized while preparing the relationship review.
    stats = db.execute(f"""
        WITH l AS (SELECT {join.left_key} AS k, count(*) AS n FROM {join.left} GROUP BY k),
             r AS (SELECT {join.right_key} AS k, count(*) AS n FROM {join.right} GROUP BY k)
        SELECT sum(l.n), sum(r.n), count(l.k), count(r.k),
               sum(l.n) FILTER (WHERE l.k IS NULL), sum(r.n) FILTER (WHERE r.k IS NULL),
               count(*) FILTER (WHERE l.n IS NOT NULL AND r.n IS NOT NULL),
               sum(l.n) FILTER (WHERE r.n IS NOT NULL), sum(r.n) FILTER (WHERE l.n IS NOT NULL),
               sum(l.n * r.n), bool_or(l.n > 1 AND r.n > 1)
        FROM l FULL JOIN r ON l.k = r.k
    """).fetchone()
    rows_a, rows_b, uniq_a, uniq_b, blank_a, blank_b, matched, seen_a, seen_b, total, fanout = (
        n or 0 for n in stats
    )
    require(matched, _NO_MATCH)
    output = total + (rows_a - seen_a if join.kind == "LEFT" else 0)
    require(output <= MAX_JOIN_ROWS, _TOO_MANY)
    left = "many" if rows_a - blank_a > uniq_a else "one"
    right = "many" if rows_b - blank_b > uniq_b else "one"
    return {
        "left": f"{join.left}.{join.left_key}",
        "right": f"{join.right}.{join.right_key}",
        "kind": left + "_to_" + right,
        "leftRows": rows_a,
        "rightRows": rows_b,
        "leftUnique": uniq_a,
        "rightUnique": uniq_b,
        "leftBlank": blank_a,
        "rightBlank": blank_b,
        "leftMatched": seen_a,
        "rightMatched": seen_b,
        "matched": matched,
        "joinedRows": total,
        "how": join.kind,
        "outputRows": output,
        "fanout": bool(fanout),
        "repeatedLeft": total > seen_a,
        "repeatedRight": total > seen_b,
    }


def _chain(db: duckdb.DuckDBPyConnection, joins: list[Join], links: list[dict]) -> None:
    """Count (A JOIN B) JOIN C without generating even the A/B row pairs.

    The middle table M is whichever of A or B connects to C. Weight each M
    row by its multiplicity in the first join. The resulting histogram on
    the M/C key gives both the exact final size and shared repeated matches.
    """
    first, second = joins
    middle = second.left
    if middle == first.left:
        outer, key, mid_key = first.right, first.right_key, first.left_key
    else:
        outer, key, mid_key = first.left, first.left_key, first.right_key
    # A LEFT B retains unmatched A rows. Through B, their B keys are NULL,
    # so they survive the second join only if that is also a LEFT join.
    default = int(first.kind == "LEFT" and middle == first.left)
    orphans = (
        links[0]["leftRows"] - links[0]["leftMatched"]
        if middle == first.right and first.kind == second.kind == "LEFT"
        else 0
    )
    pairs, output, fanout, repeated_left, repeated_right = db.execute(f"""
        WITH side AS (SELECT {key} AS k, count(*) AS n FROM {outer} GROUP BY k),
             weighted AS (
                 SELECT m.{second.left_key} AS k, sum(coalesce(s.n, {default}))::BIGINT AS n
                 FROM {middle} m LEFT JOIN side s ON m.{mid_key} = s.k GROUP BY m.{second.left_key}
             ),
             last_side AS (SELECT {second.right_key} AS k, count(*) AS n FROM {second.right} GROUP BY k)
        SELECT sum(l.n * r.n), sum(l.n * coalesce(r.n, {int(second.kind == "LEFT")})),
               bool_or(l.n > 1 AND r.n > 1),
               bool_or(l.n > 0 AND r.n > 1), bool_or(l.n > 1 AND r.n > 0)
        FROM weighted l LEFT JOIN last_side r ON l.k = r.k
    """).fetchone()
    require(pairs, _NO_MATCH)
    output += orphans
    require(output <= MAX_JOIN_ROWS, _TOO_MANY)
    links[1].update(
        via=f"{links[0]['left']}={links[0]['right']}",
        outputRows=output,
        chainRows=output,
        fanout=bool(fanout),
        repeatedLeft=bool(repeated_left),
        repeatedRight=bool(repeated_right),
    )


def inspect_links(
    db: duckdb.DuckDBPyConnection,
    joins: list[Join],
    hidden: dict[str, set[str]],
    tick: Callable[[], None],
) -> list[dict]:
    """Inspect one relationship or a complete two-join chain."""
    links = []
    for join in joins:
        tick()
        links.append(_link(db, join, hidden))
    if len(links) == 2:
        tick()
        _chain(db, joins, links)
    return links


def check_measures(plan: QueryPlan, schema: dict[str, list[str]], links: list[dict]) -> None:
    """Every new SELECT needs its own check even when its joins are identical."""
    if not plan.functions & MEASURE_FUNCTIONS:
        return
    require(not any(link["fanout"] for link in links), _MULTIPLIED)
    # A unique parent amount repeated for multiple line items is also unsafe.
    joined = {plan.joins[0].left}
    measures = measure_sources(plan.node, schema)
    for join, link in zip(plan.joins, links, strict=True):
        if link["repeatedLeft"]:
            require(joined.isdisjoint(measures), _MULTIPLIED)
        if link["repeatedRight"]:
            require(join.right not in measures, _MULTIPLIED)
        joined.add(join.right)
