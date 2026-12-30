"""Prepare filtered observations once. Preserve original IDs for evidence links."""

from server.core.sql_values import as_number, is_filled

from .model import MetricSpec

MAX_GROUPS = 10_000
MAX_LABEL = 4_096


def _text(column: str | None) -> str:
    if not column:
        return "NULL::VARCHAR"
    return f"CASE WHEN {is_filled(column)} THEN {column} END"


def prepare(db, spec: MetricSpec) -> None:
    """x is null for every excluded observation, y is the paired denominator."""
    where = " AND ".join(f.predicate() for f in spec.filters) or "true"
    args = [f.parameter() for f in spec.filters]
    x, y, blank = "1", "NULL::INTEGER", "false"
    if spec.columnId:
        inputs = [spec.columnId, *spec.subtract]
        if spec.denominatorId:
            inputs.append(spec.denominatorId)
        blank = " OR ".join(f"NOT {is_filled(c)}" for c in inputs)
        if spec.kind == "distinct":
            x = _text(spec.columnId)
        elif spec.kind == "share":
            x = f"({_text(spec.columnId)} = ?)::INTEGER"
            args.insert(0, spec.match)
        elif spec.kind == "ratio":
            x, y = map(as_number, inputs)
        else:
            x = " - ".join(map(as_number, inputs))

    projected = "amount"
    if spec.kind == "ratio":
        projected = "CASE WHEN y IS NOT NULL THEN amount END"
    db.execute(
        f"""CREATE TEMP TABLE facts AS
            SELECT rid, label, {projected} AS x, y, missing FROM (
                SELECT rid, {_text(spec.groupBy)} AS label, {x} AS amount, {y} AS y,
                       {blank} AS missing
                FROM src WHERE {where}
            )""",
        args,
    )


def group_limit(db, spec: MetricSpec) -> tuple[int, bool]:
    if not spec.groupBy:
        return 0, False
    # Never present the leader of a sample as the leader of all groups.
    count, longest = db.execute(f"""
        SELECT count(*), max(length(label))
        FROM (SELECT DISTINCT label FROM facts LIMIT {MAX_GROUPS + 1})
    """).fetchone()
    return count, count > MAX_GROUPS or (longest or 0) > MAX_LABEL


def mark_duplicates(db, width: int) -> None:
    """Hash narrows the search on wide snapshots. Only exact rows are removed."""
    fields = ", ".join(f"c{i}" for i in range(width))
    db.execute(f"""
        CREATE TEMP TABLE candidates AS
        WITH keys AS (
            SELECT rid, hash({fields}) AS h FROM src SEMI JOIN facts USING (rid)
        )
        SELECT rid FROM keys SEMI JOIN (
            SELECT h FROM keys GROUP BY h HAVING count(*) > 1
        ) USING (h)
    """)
    db.execute(f"""
        CREATE TEMP TABLE duplicates AS
        SELECT rid FROM candidates ANTI JOIN (
            SELECT min(rid) AS rid FROM src SEMI JOIN candidates USING (rid)
            GROUP BY {fields}
        ) USING (rid)
    """)


def evidence(db, condition: str) -> tuple[int, list[int]]:
    count, ids = db.execute(f"SELECT count(*), min(rid, 5) FROM facts WHERE {condition}").fetchone()
    return count, sorted(ids or [])
