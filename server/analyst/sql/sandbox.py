"""Restricted SELECTs over immutable DAIL snapshots in a private in-memory database.

The model does not name files. PyArrow reads the approved snapshots. DuckDB's
own parser checks the statement before any user-selected expressions are bound.
"""

import math
import re
import time
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import date
from datetime import time as wall_time
from decimal import Decimal

import duckdb
import pyarrow.parquet as pq

from server.analyst.sql.joins import check_measures, inspect_links
from server.analyst.sql.plan import Join, QueryPlan, SqlError, require
from server.core.sql_values import as_date, as_number, as_timestamp, is_filled

SQL_GUIDE = """One read-only DuckDB SELECT per query. Tables t1,t2,... and columns c0,c1,...
are exact ids. All inputs are VARCHAR, blank-only values become NULL. Use num(c1) for
numbers (DECIMAL with point OR comma; space thousands). Compare count(num(c1)) with
count(c1) for coverage. day_value(c2) strips time; use stamp_value(c2) for local timestamps
(YYYY-MM-DD or DD.MM.YYYY with optional HH:MM:SS and microseconds). Invalid values return
NULL. For elapsed hours use date_diff('microsecond',stamp_value(c2),stamp_value(c3))/3600000000.
Preserve raw id strings. Use raw group labels. Only a short literal prefix or suffix
is allowed with ||. Aliases should describe the result. Return up to 100 rows,
20 columns. Use WHERE, CASE, count, count(distinct ...), sum, avg, min/max, stddev,
median(num(c1)) for a numeric median (plain aggregate only, use CASE inside for conditions),
count(distinct (c0,c1)) for pairs (filter out rows with missing key parts if appropriate),
quantile_cont, corr, trim, upper/lower, date_trunc, GROUP BY, HAVING, ORDER BY, LIMIT.
For top per group use row_number() over(partition by ... order by ... desc, ...) and QUALIFY.
Nonrecursive WITH and SELECT subqueries in FROM allowed. Use up to THREE distinct base tables
per query. Chain at most two INNER/LEFT JOINs, each on one direct equality to an earlier
base table: FROM t1 a JOIN t2 b ON a.c0=b.c1 JOIN t3 c ON b.c2=c.c0. Use actual keys.
Never sum/average repeated parent values. For many-to-many or two independent detail tables
run separate aggregates per source. No JOINs on CTEs. No matches and >2M joins are rejected.
No other joins, scalar subqueries, UNION, table functions, files, system objects or commands."""

MAX_ROWS = 100
MAX_COLUMNS = 20
TIMEOUT = 15


def _result(db, sql):
    relation = db.sql(sql).limit(MAX_ROWS + 1)
    columns = relation.columns
    require(len(columns) <= MAX_COLUMNS, "Select at most 20 columns.")
    require(all(len(label) <= 120 for label in columns), "Use short output aliases.")
    rows = relation.fetchall()
    truncated = len(rows) > MAX_ROWS

    def scalar(value):
        nonlocal truncated
        if isinstance(value, Decimal):
            # Keep exact decimals as strings if a JavaScript number would round.
            if value == value.to_integral_value():
                value = int(value)
            elif Decimal(str(float(value))) == value:
                return float(value)
            else:
                return str(value)
        if isinstance(value, int):
            return str(value) if abs(value) >= 2**53 else value
        if isinstance(value, (date, wall_time)):
            return value.isoformat()
        if isinstance(value, str):
            if len(value) > 256:
                truncated = True
                return value[:255] + "…"
            return value
        if isinstance(value, float):
            require(math.isfinite(value), "Nonfinite result. Guard denominators with NULLIF.")
            return value
        require(value is None, "Select scalar columns only.")
        return None

    values = [[scalar(v) for v in row] for row in rows[:MAX_ROWS]]
    return {"columns": columns, "rows": values, "truncated": truncated}


class Sandbox:
    """Only controller-provided tN snapshots enter a private, memory-only database."""

    def __init__(self, sources, check, hidden=None, headings=None):
        self.sources = dict(sources)
        self.headings = headings or {}
        require(all(re.fullmatch(r"t[0-9]+", name) for name in self.sources))
        self.hidden = {name: set(cols) for name, cols in (hidden or {}).items()}
        self.check = check

    def __enter__(self):
        self.check()
        self.loaded: dict[str, set[str]] = {}
        self.schema: dict[str, list[str]] = {}
        # Cache only inside this immutable snapshot and this approval cycle.
        self._inspected: dict[str, QueryPlan] = {}
        self._links: dict[tuple[Join, ...], list[dict]] = {}
        self.db = duckdb.connect(
            ":memory:",
            config={
                "threads": 2,
                "memory_limit": "384MB",
                "temp_directory": "",
                "max_temp_directory_size": "0B",
                "max_expression_depth": "100",
                "python_enable_replacements": False,
                "autoinstall_known_extensions": False,
                "autoload_known_extensions": False,
                "allow_community_extensions": False,
                "allow_unsigned_extensions": False,
            },
        )
        try:
            self.db.execute("SET enable_external_access = false")
            # Keep the inspected intermediate join order, including for three
            # tables that happen to share the same key.
            self.db.execute("SET disabled_optimizers='join_order,build_side_probe_side'")
            self.db.execute("CREATE MACRO num(v) AS " + as_number("v"))
            self.db.execute("CREATE MACRO day_value(v) AS " + as_date("v"))
            self.db.execute("CREATE MACRO stamp_value(v) AS " + as_timestamp("v"))
            # As in the manual engine, keep the midpoint in fixed-point
            # arithmetic. DuckDB's interpolated median can lose whole units.
            self.db.execute("""
                CREATE MACRO median(v) AS
                (quantile_disc(v, 0.5 ORDER BY v ASC) +
                 quantile_disc(v, 0.5 ORDER BY v DESC)) * 0.5
            """)
            self.db.execute("SET lock_configuration = true")
        except duckdb.Error:
            self.db.close()
            raise SqlError("Unable to initialize the read-only database.") from None
        self.pool = ThreadPoolExecutor(1)
        return self

    def __exit__(self, *exc):
        self.pool.shutdown(wait=True)
        self.db.close()

    def _load(self, table: str, needed: set[str] | None) -> None:
        if table in self.loaded:
            fields = set(self.schema[table])
            required = fields if needed is None else needed & fields
            if required <= self.loaded[table]:
                return
        with pq.ParquetFile(self.sources[table]) as parquet:
            names = parquet.schema_arrow.names
            require(names and names == [f"c{i}" for i in range(len(names))])
            self.schema[table] = names
            if needed is not None:
                names = [name for name in names if name in needed]
            self.loaded.pop(table, None)
            hidden = self.hidden.get(table, ())
            visible = [name for name in names if name not in hidden]
            # count(*) needs only the row count from the Parquet metadata.
            columns = ", ".join(f"{name} VARCHAR" for name in names) or "c0 VARCHAR"
            # A cancelled earlier load may have left an incomplete table.
            self.db.execute(f"CREATE OR REPLACE TEMP TABLE {table} ({columns})")
            if not visible:
                self.db.execute(
                    f"INSERT INTO {table} SELECT "
                    + ",".join(["NULL"] * max(1, len(names)))
                    + " FROM range(?)",
                    [parquet.metadata.num_rows],
                )
            else:
                projection = ", ".join(
                    f"CASE WHEN {is_filled(k)} THEN {k} END" if k not in hidden else "NULL"
                    for k in names
                )
                for batch in parquet.iter_batches(
                    columns=visible, batch_size=16384, use_threads=False
                ):
                    self._tick()
                    self.db.register("_batch", batch)
                    try:
                        self.db.execute(f"INSERT INTO {table} SELECT {projection} FROM _batch")
                    finally:
                        self.db.unregister("_batch")
        self.loaded[table] = set(names)

    def _tick(self) -> None:
        require(time.monotonic() < self.deadline, "SQL time limit exceeded.")

    def _load_sources(self, plan: QueryPlan) -> None:
        for table in sorted(plan.tables):
            self._tick()
            self._load(table, plan.columns)
        self._tick()

    def _inspect(self, plan: QueryPlan) -> list[dict]:
        if not plan.joins:
            return []
        # The same chain can be used by several metrics in one batch. Only
        # cardinalities are shared. Approval and double counting depend on SQL.
        key = tuple(plan.joins)
        if key not in self._links:
            self._load_sources(plan)
            self._links[key] = inspect_links(self.db, plan.joins, self.hidden, self._tick)
        links = self._links[key]
        check_measures(plan, self.schema, links)
        return [link.copy() for link in links]

    def _execute(self, sql: str, plan: QueryPlan) -> dict:
        require(
            not plan.joins or sql in self._inspected, "Review the join before executing this query."
        )
        self._load_sources(plan)
        # Only the trusted loader above writes temporary tables. Never
        # commit any work from the supplied SELECT, even in this private DB.
        self.db.execute("BEGIN TRANSACTION READ ONLY")
        try:
            result = _result(self.db, sql)
            if self.headings:
                labels = plan.display_columns(result["columns"], self.headings)
                if labels != result["columns"]:
                    result["displayColumns"] = labels
            return result
        finally:
            self.db.execute("ROLLBACK")

    def _work(self, sql: str, inspect: bool):
        try:
            plan = self._inspected.get(sql) or QueryPlan(self.db, sql, self.sources)
            if inspect:
                return plan, self._inspect(plan)
            return self._execute(sql, plan)
        except duckdb.OutOfMemoryException:
            raise SqlError("Query exceeds the memory limit. Use a smaller aggregation.") from None
        except duckdb.BinderException:
            raise SqlError(
                "Check column ids, grouping and types. Use num() for arithmetic."
            ) from None
        except (duckdb.Error, ValueError, RecursionError, KeyError, TypeError, OSError):
            # Engine diagnostics can contain file paths, fragments of data or SQL.
            raise SqlError(
                "Invalid SELECT. Check SQL syntax and use only supported operations."
            ) from None

    def _run(self, sql, inspect):
        self.check()
        self.deadline = time.monotonic() + TIMEOUT
        task = self.pool.submit(self._work, sql, inspect)
        try:
            while not task.done():
                try:
                    task.result(timeout=0.1)
                except TimeoutError:
                    self.check()
                    self._tick()
            self.check()
            self._tick()
            return task.result()
        finally:
            if not task.done():
                self.deadline = 0
                self.db.interrupt()
                # The next calculation must not reset a cancelled worker's deadline.
                wait([task])

    def inspect(self, sql: str) -> list[dict]:
        """Retain the checked plan only after all cancellation checks pass."""
        plan, links = self._run(sql, True)
        self._inspected[sql] = plan
        return links

    def execute(self, sql: str) -> dict:
        return self._run(sql, False)
