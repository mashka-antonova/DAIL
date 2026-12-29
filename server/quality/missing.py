"""Missing-value patterns for rows, and exact co-occurrence counts for columns.

Keep the full bit string in column order for drill-down and duplicate checks.
Only columns with varying missingness need a per-row test or an intersection.
"""

from collections.abc import Callable, Iterator

from duckdb import DuckDBPyConnection

# Bound the number of subqueries per join and the size of each Arrow batch.
MASK_BATCH = 12
HEAT_BATCH = 24


def _condition(db: DuckDBPyConnection, index: int, profile: dict) -> str:
    # Equal counts alone are insufficient when the policy excludes empty strings.
    if profile["missing"] == profile["empty"] and db.execute(
        f"SELECT missing FROM p{index} WHERE v=''"
    ).fetchone() == (True,):
        return f"c{index}=''"
    return f"c{index} IN (SELECT v FROM p{index} WHERE missing)"


def _mask_parts(db, profiles, count: int) -> Iterator[str]:
    """Group adjacent constant bits. Only varying columns count towards the join limit."""
    terms = []
    fixed = []
    varying = 0
    for i, profile in enumerate(profiles):
        missing = profile["missing"]
        if missing == 0 or missing == count:
            fixed.append("1" if missing else "0")
            continue
        if varying == MASK_BATCH:
            yield " || ".join(terms)
            terms.clear()
            varying = 0
        if fixed:
            terms.append(f"'{''.join(fixed)}'")
            fixed.clear()
        terms.append(f"if({_condition(db, i, profile)},'1','0')")
        varying += 1
    if fixed:
        terms.append(f"'{''.join(fixed)}'")
    yield " || ".join(terms)


def _save_patterns(db, profiles, count: int, tick: Callable[[], None]) -> None:
    parts = list(_mask_parts(db, profiles, count))
    source = "src"
    expression = parts[0]
    temporary = []
    if len(parts) > 1:
        for index, part in enumerate(parts):
            name = f"mask{index}"
            db.execute(f"CREATE TEMP TABLE {name} AS SELECT rid, {part} AS m{index} FROM src")
            temporary.append(name)
            tick()
        source = temporary[0] + "".join(f" JOIN {name} USING(rid)" for name in temporary[1:])
        expression = " || ".join(f"m{i}" for i in range(len(parts)))
    # Some masks contain token lookup subqueries. Materialize the alias in
    # a separate projection so DuckDB can safely use it to count missing fields.
    db.execute(f"""CREATE TABLE pattern_rows AS
        SELECT rid, mask, length(replace(mask,'0',''))::int AS n
        FROM (SELECT rid, {expression} AS mask FROM {source}) AS masks
        ORDER BY rid""")
    for name in temporary:
        db.execute(f"DROP TABLE {name}")
    tick()


def _cooccurrences(db, totals: list[int], count: int, tick: Callable[[], None]) -> list[list[int]]:
    # Intersecting an empty or full set with any column gives the smaller total.
    # This also fills the diagonal. Recompute just the variable off-diagonal pairs.
    heat = [[min(a, b) for b in totals] for a in totals]
    varying = [i for i, total in enumerate(totals) if 0 < total < count]
    if len(varying) < 2:
        return heat
    bits: dict[int, int] = {}
    valid_bits = (1 << count) - 1
    for start in range(0, len(varying), HEAT_BATCH):
        indices = varying[start : start + HEAT_BATCH]
        terms = ", ".join(f"substr(mask,{i + 1},1)='1' b{i}" for i in indices)
        table = db.sql(f"SELECT {terms} FROM pattern_rows ORDER BY rid").to_arrow_table()
        for i, column in zip(indices, table.columns, strict=True):
            # Arrow packs booleans least-significant bit first. Ignore padding.
            packed = column.combine_chunks().buffers()[1]
            current = int.from_bytes(packed, "little") & valid_bits
            for j, other in bits.items():
                heat[i][j] = heat[j][i] = (current & other).bit_count()
            bits[i] = current
        tick()
    return heat


def _empty_rows(db, profiles: list[dict]) -> int:
    # Literal empty fields differ from configurable missing-value markers.
    if any(p["empty"] == 0 for p in profiles):
        return 0
    condition = " AND ".join(f"c{i}=''" for i in range(len(profiles)))
    return db.execute("SELECT count(*) FROM src WHERE " + condition).fetchone()[0]


def missing_matrix(
    db: DuckDBPyConnection, profiles: list[dict], count: int, tick: Callable[[], None]
) -> dict:
    """Save masks for later inspection and return the audit summary."""
    _save_patterns(db, profiles, count, tick)
    heat = _cooccurrences(db, [p["missing"] for p in profiles], count, tick)
    distribution = [0] * (len(profiles) + 1)
    for n, size in db.execute("SELECT n,count(*) FROM pattern_rows GROUP BY n").fetchall():
        distribution[n] = size
    patterns = db.execute("""SELECT mask,count(*) AS k FROM pattern_rows WHERE n>0
                    GROUP BY mask ORDER BY k DESC,mask LIMIT 50""").fetchall()
    return {
        "distribution": distribution,
        "complete": distribution[0],
        "emptyRows": _empty_rows(db, profiles),
        "total": sum(i * n for i, n in enumerate(distribution)),
        "heat": heat,
        "patterns": [
            {"columns": [i for i, c in enumerate(mask) if c == "1"], "count": n}
            for mask, n in patterns
        ],
    }
