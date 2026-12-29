"""Restricted SELECTs over immutable DAIL snapshots in a private in-memory database.

The model does not name files. PyArrow reads the approved snapshots. DuckDB's
own parser checks the statement before any user-selected expressions are bound.
"""

import json
import math
import re
import time
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import date, time as wall_time
from decimal import Decimal

import duckdb
import pyarrow.parquet as pq

from .query_engine import _date, _filled, _number, _stamp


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
MAX_JOIN_ROWS = 2_000_000
TIMEOUT = 15


class SqlError(Exception):
    """Only these fixed, non-sensitive errors are suitable for the next turn."""


def _require(ok, message="Unsupported SQL. Use a single read-only SELECT on the supplied tables."):
    if not ok:
        raise SqlError(message)


AGGREGATES = set("""
    count count_star countif count_if sum avg mean min max median mode quantile quantile_cont
    quantile_disc stddev stddev_pop stddev_samp var_pop var_samp variance corr covar_pop covar_samp
    regr_slope regr_intercept regr_r2 bool_and bool_or any_value first last
""".split())
FUNCTIONS = AGGREGATES | set("""
    row row_number rank dense_rank percent_rank cume_dist lag lead ntile first_value last_value
    + - * / // % ** ^ || ~~ !~~ ~~* !~~* abs round floor ceil ceiling sqrt pow power exp log ln
    sign trunc greatest least nullif if num day_value trim ltrim rtrim upper lower length
    left right substr substring contains starts_with ends_with year month day hour minute second stamp_value
    quarter week dayofweek isodow dayname monthname date_diff datediff date_part date_trunc
    strftime to_years to_months to_days
""".split())
TYPES = set("varchar string text decimal numeric bigint int integer smallint float double "
            "real bool boolean date timestamp datetime time interval".split())
CLASSES = set("FUNCTION WINDOW COLUMN_REF CONSTANT STAR TYPE CAST CASE COMPARISON "
              "CONJUNCTION OPERATOR BETWEEN".split())


def _expression(value, functions):
    """Check all nested expressions, including window clauses and FILTER."""
    if isinstance(value, list):
        for item in value:
            _expression(item, functions)
    if not isinstance(value, dict):
        return
    cls = value.get("class")
    _require(cls is None or cls in CLASSES, "Unsupported expression. Use a CTE instead of a scalar subquery.")
    _require("from_table" not in value and "table_name" not in value)
    if cls in {"FUNCTION", "WINDOW", "TYPE"}:
        name = value.get("type_name" if cls == "TYPE" else "function_name", "").lower()
        _require(name in (TYPES if cls == "TYPE" else FUNCTIONS)
                 and len(value["qualified_name"]["path"]) == 1,
                 "Unsupported function or cast. Use only scalar and aggregate functions from the guide.")
        if cls != "TYPE":
            functions.add(name)
        if name == "||":
            # A label such as 'Group ' || trim(c1) needs no general-purpose
            # concatenation of two unbounded expressions.
            args = [a.get("expression", {}).get("literal", {}) for a in value.get("arguments", [])]
            _require(len(args) == 2 and any(
                a.get("kind") == "STRING" and len(a.get("text", "")) <= 64 for a in args
            ), "For group labels use a column directly or add a short literal prefix.")
        if name in {"min", "max", "first", "last"}:
            _require(len(value.get("arguments", [])) == 1)
    if cls == "STAR":
        _require(set(value) <= {"class", "type", "relation_name", "query_location", "query_location_length"})
    if cls == "COLUMN_REF":
        _require(1 <= len(value["column_names"]) <= 2)
    if cls == "OPERATOR":
        _require(value["type"] in {"OPERATOR_IS_NULL", "OPERATOR_IS_NOT_NULL", "OPERATOR_NOT",
                                   "OPERATOR_COALESCE", "COMPARE_IN", "COMPARE_NOT_IN", "OPERATOR_TRY"})
    for child in value.values():
        _expression(child, functions)


_JOIN_RULE = ("Use one or two direct INNER or LEFT JOINs of different base tables, "
              "each on one qualified equality such as t1.c0 = t2.c1.")
_NO_MATCH = "No matching keys. Check the relationship and use compatible ids or separate queries."
_TOO_MANY = "Join exceeds two million rows. Choose more specific keys."
_MULTIPLIED = ("Join duplicates measures. Avoid SUM or AVG across repeated matches. "
               "Calculate separate aggregates by source table instead.")


def _walk(value, *, skip=()):
    if isinstance(value, dict):
        yield value
        for key, child in value.items():
            if key not in skip:
                yield from _walk(child, skip=skip)
    elif isinstance(value, list):
        for child in value:
            yield from _walk(child, skip=skip)


def _projection(tree):
    """Keep canonical fields used anywhere, including predicates and join keys.

    Wildcards, whole-row references, computed aliases and positional queries
    fall back to the full schema. Never infer columns from raw SQL substrings.
    """
    columns = set()
    for expr in _walk(tree):
        if expr.get("class") == "STAR":
            return None
        if expr.get("class") == "COLUMN_REF":
            column = expr["column_names"][-1].lower()
            if not re.fullmatch(r"c[0-9]+", column):
                return None
            columns.add(column)
    return columns


def _measure_sources(node, schema):
    """Trace amounts through simple projections before checking for repeated sums."""
    measures = set()

    def scan(query, known, labels=()):
        known = known.copy()
        for cte in query["cte_map"].get("map", []):
            entry = cte["value"]
            known[cte["key"].lower()] = scan(entry["query_node"], known, entry.get("aliases", []))
        bindings = {}

        def bind(source):
            if source["type"] == "JOIN":
                bind(source["left"])
                bind(source["right"])
            elif source["type"] == "SUBQUERY":
                bindings[source.get("alias", "").lower()] = scan(
                    source["subquery"]["node"], known, source.get("column_name_alias", []))
            else:
                name = source["table_name"].lower()
                bindings[source.get("alias", name).lower()] = known[name]

        bind(query["from_table"])

        def origin(value, *, grouping=False):
            sources = set()
            # A condition on the order status does not make the item cost
            # an order-level amount. Only trace the calculated value.
            skip = () if grouping else {"filter", "when_expr", "order_bys"}
            for ref in _walk(value, skip=skip):
                if grouping and ref.get("class") == "WINDOW":
                    # Row numbers, for instance, can distinguish two lines
                    # even when every projected parent value is the same.
                    return set()
                if ref.get("class") != "COLUMN_REF":
                    continue
                cols = ref["column_names"]
                for alias, fields in bindings.items():
                    if len(cols) == 1 or alias == cols[0].lower():
                        sources.update(fields.get(cols[-1].lower(), ()))
            return sources

        for expr in _walk(query, skip={"cte_map", "from_table"}):
            if expr.get("function_name", "").lower() in {"sum", "avg", "mean"}:
                sources = origin(expr.get("arguments"))
                if len(sources) == 1:
                    measures.update(sources)

        output = {}
        keys = {}
        automatic = []

        def append(name, sources, key_sources, expression=None):
            name = (labels[len(output)] if len(output) < len(labels) else name).lower()
            label, index = name, 0
            while label in output:
                index += 1
                label = f"{name}_{index}"
            output[label] = sources
            keys[label] = key_sources
            if query.get("aggregate_handling") == "FORCE_AGGREGATES" and not any(
                    part.get("function_name", "").lower() in AGGREGATES for part in _walk(expression)):
                automatic.append(key_sources)

        for field in query["select_list"]:
            if field.get("class") == "STAR":
                qualifier = field.get("relation_name", "").lower()
                for alias, fields in bindings.items():
                    if qualifier and qualifier != alias:
                        continue
                    for column, tables in fields.items():
                        append(column, tables, tables)
            else:
                append(field.get("alias") or field.get("column_names", [""])[-1],
                       origin(field), origin(field, grouping=True), field)

        # DISTINCT(order, amount, item) can still repeat the order amount.
        # Retire a source only if the grouping key consists of its fields.
        def key_sources(expr):
            literal = expr.get("literal", {})
            if literal.get("kind") == "INTEGER":
                index = int(literal["text"]) - 1
                return list(keys.values())[index] if 0 <= index < len(keys) else set()
            sources = origin(expr, grouping=True)
            if not sources and expr.get("class") == "COLUMN_REF" and len(expr["column_names"]) == 1:
                return keys.get(expr["column_names"][0].lower(), set())
            return sources

        groups = []
        if query.get("group_expressions"):
            groups.append([key_sources(expr) for expr in query["group_expressions"]])
        elif automatic:
            groups.append(automatic)
        for modifier in query.get("modifiers", []):
            if modifier["type"] == "DISTINCT_MODIFIER":
                targets = modifier.get("distinct_on_targets")
                groups.append([key_sources(expr) for expr in targets] if targets else list(keys.values()))
        for group in groups:
            if group and all(group) and len(set.union(*group)) == 1:
                output = {label: sources - group[0] for label, sources in output.items()}
        return output

    scan(node, {name: {c: {name} for c in fields} for name, fields in schema.items()})
    return measures


class _Plan:
    """Check scopes and collect only canonical names, never arbitrary SQL fragments."""
    def __init__(self, db, sql, allowed):
        self.allowed = allowed
        self.tables = set()
        self.joins = []
        self.functions = set()
        _require(isinstance(sql, str) and 0 < len(sql) <= 8000 and "\x00" not in sql)
        statements = db.extract_statements(sql)
        _require(len(statements) == 1 and statements[0].type == duckdb.StatementType.SELECT)
        tree = json.loads(db.execute(
            "SELECT json_serialize_sql(?, skip_null:=true, skip_empty:=true, skip_default:=true)", [sql]
        ).fetchall()[0][0])
        _require(not tree["error"] and len(tree["statements"]) == 1)
        self.node = tree["statements"][0]["node"]
        self._query(self.node, set())
        _require(len(self.tables) == len(self.joins) + 1, _JOIN_RULE)
        self.columns = _projection(self.node)

    def display_columns(self, columns, fields):
        """Recover real headings for direct references only. Keep SQL aliases intact."""
        source = self.node["from_table"]
        selected = self.node["select_list"]
        if source["type"] != "BASE_TABLE" or len(selected) != len(columns):
            return columns
        names = fields.get(source["table_name"].lower(), {})
        labels = []
        for item, name in zip(selected, columns, strict=True):
            if item.get("class") == "COLUMN_REF" and not item.get("alias"):
                name = names.get(item["column_names"][-1].lower()) or name
            labels.append(name)
        return labels if len(set(labels)) == len(labels) else columns

    def _query(self, node, known):
        _require(node["type"] == "SELECT_NODE")
        _require(len(node.get("group_sets", [])) <= 1 and len(node.get("select_list", [])) <= 40)
        scope = known.copy()
        for cte in node["cte_map"].get("map", []):
            name = cte["key"].lower()
            _require(name and name not in scope and name not in self.allowed)
            self._query(cte["value"]["query_node"], scope)
            scope.add(name)
        source = node["from_table"]
        if source["type"] == "SUBQUERY":
            self._query(source["subquery"]["node"], scope)
        elif source["type"] == "JOIN":
            self._join(source)
        else:
            self._base(source, scope)
        _expression({key: value for key, value in node.items() if key not in {"cte_map", "from_table"}},
                    self.functions)

    def _base(self, source, scope):
        _require(source["type"] == "BASE_TABLE"
                 and set(source) <= {"type", "alias", "table_name", "qualified_name",
                                     "query_location", "query_location_length"}
                 and len(source["qualified_name"]["path"]) == 1)
        table = source["table_name"].lower()
        if table not in scope:
            _require(table in self.allowed, "Unknown table. Use only supplied table ids.")
            self.tables.add(table)
        return table, source.get("alias", table).lower()

    def _join(self, node):
        # A single left-deep tree. Each new table must connect to exactly one
        # previous table with an equality of two original, qualified columns.
        _require(not self.joins, _JOIN_RULE)
        edges = []
        while node["type"] == "JOIN":
            _require(len(edges) < 2 and node["ref_type"] == "REGULAR"
                     and node["join_type"] in {"INNER", "LEFT"} and not node.get("alias")
                     and node["right"]["type"] == "BASE_TABLE", _JOIN_RULE)
            edges.append(node)
            node = node["left"]
        table, alias = self._base(node, set())
        aliases = {alias: table}
        for edge in reversed(edges):
            b, alias_b = self._base(edge["right"], set())
            _require(alias_b not in aliases and b not in aliases.values(), _JOIN_RULE)
            test = edge.get("condition", {})
            _require(test.get("type") == "COMPARE_EQUAL", _JOIN_RULE)
            keys = {}
            for expr in (test["left"], test["right"]):
                _require(expr["class"] == "COLUMN_REF" and len(expr["column_names"]) == 2, _JOIN_RULE)
                alias, col = (s.lower() for s in expr["column_names"])
                _require(re.fullmatch(r"c[0-9]+", col), _JOIN_RULE)
                keys[alias] = col
            _require(len(keys) == 2 and alias_b in keys, _JOIN_RULE)
            y = keys.pop(alias_b)
            alias_a, x = keys.popitem()
            _require(alias_a in aliases, _JOIN_RULE)
            self.joins.append((aliases[alias_a], x, b, y, edge["join_type"]))
            aliases[alias_b] = b


def _link(db, join, hidden):
    a, x, b, y, how = join
    _require(x not in hidden.get(a, ()) and y not in hidden.get(b, ()),
             "A hidden column cannot be used as a join key.")
    # Only unique-key histograms meet here. No cross-table user rows are
    # materialized while preparing the relationship review.
    stats = db.execute(f"""
        WITH l AS (SELECT {x} AS k, count(*) AS n FROM {a} GROUP BY k),
             r AS (SELECT {y} AS k, count(*) AS n FROM {b} GROUP BY k)
        SELECT sum(l.n), sum(r.n), count(l.k), count(r.k),
               sum(l.n) FILTER (WHERE l.k IS NULL), sum(r.n) FILTER (WHERE r.k IS NULL),
               count(*) FILTER (WHERE l.n IS NOT NULL AND r.n IS NOT NULL),
               sum(l.n) FILTER (WHERE r.n IS NOT NULL), sum(r.n) FILTER (WHERE l.n IS NOT NULL),
               sum(l.n * r.n), bool_or(l.n > 1 AND r.n > 1)
        FROM l FULL JOIN r ON l.k = r.k
    """).fetchall()[0]
    rows_a, rows_b, uniq_a, uniq_b, blank_a, blank_b, matched, seen_a, seen_b, total, fanout = (
        n or 0 for n in stats
    )
    _require(matched, _NO_MATCH)
    output = total + (rows_a - seen_a if how == "LEFT" else 0)
    _require(output <= MAX_JOIN_ROWS, _TOO_MANY)
    left = "many" if rows_a - blank_a > uniq_a else "one"
    right = "many" if rows_b - blank_b > uniq_b else "one"
    return {
        "left": f"{a}.{x}", "right": f"{b}.{y}", "kind": left + "_to_" + right,
        "leftRows": rows_a, "rightRows": rows_b, "leftUnique": uniq_a, "rightUnique": uniq_b,
        "leftBlank": blank_a, "rightBlank": blank_b, "leftMatched": seen_a, "rightMatched": seen_b,
        "matched": matched, "joinedRows": total, "how": how,
        "outputRows": output, "fanout": bool(fanout),
        "repeatedLeft": total > seen_a, "repeatedRight": total > seen_b,
    }


def _chain(db, joins, links):
    """Count (A JOIN B) JOIN C without generating even the A/B row pairs.

    The middle table M is whichever of A or B connects to C. Weight each M
    row by its multiplicity in the first join. The resulting histogram on
    the M/C key gives both the exact final size and shared repeated matches.
    """
    a, x, b, y, first = joins[0]
    middle, z, c, w, second = joins[1]
    outer, key, mid_key = (b, y, x) if middle == a else (a, x, y)
    # A LEFT B retains unmatched A rows. Through B, their B keys are NULL,
    # so they survive the second join only if that is also a LEFT join.
    default = int(first == "LEFT" and middle == a)
    orphans = (links[0]["leftRows"] - links[0]["leftMatched"]
               if middle == b and first == second == "LEFT" else 0)
    pairs, output, fanout, repeated_left, repeated_right = db.execute(f"""
        WITH side AS (SELECT {key} AS k, count(*) AS n FROM {outer} GROUP BY k),
             weighted AS (
                 SELECT m.{z} AS k, sum(coalesce(s.n, {default}))::BIGINT AS n
                 FROM {middle} m LEFT JOIN side s ON m.{mid_key} = s.k GROUP BY m.{z}
             ),
             last_side AS (SELECT {w} AS k, count(*) AS n FROM {c} GROUP BY k)
        SELECT sum(l.n * r.n), sum(l.n * coalesce(r.n, {int(second == "LEFT")})),
               bool_or(l.n > 1 AND r.n > 1),
               bool_or(l.n > 0 AND r.n > 1), bool_or(l.n > 1 AND r.n > 0)
        FROM weighted l LEFT JOIN last_side r ON l.k = r.k
    """).fetchone()
    _require(pairs, _NO_MATCH)
    output += orphans
    _require(output <= MAX_JOIN_ROWS, _TOO_MANY)
    links[1].update(via=f"{a}.{x}={b}.{y}", outputRows=output, chainRows=output,
                    fanout=bool(fanout), repeatedLeft=bool(repeated_left),
                    repeatedRight=bool(repeated_right))


def _result(db, sql):
    relation = db.sql(sql).limit(MAX_ROWS + 1)
    columns = relation.columns
    _require(len(columns) <= MAX_COLUMNS, "Select at most 20 columns.")
    _require(all(len(label) <= 120 for label in columns), "Use short output aliases.")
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
            _require(math.isfinite(value), "Nonfinite result. Guard denominators with NULLIF.")
            return value
        _require(value is None, "Select scalar columns only.")
        return None

    values = [[scalar(v) for v in row] for row in rows[:MAX_ROWS]]
    return {"columns": columns, "rows": values, "truncated": truncated}


class Sandbox:
    """Only controller-provided tN snapshots enter a private, memory-only database."""

    def __init__(self, sources, check, hidden=None, headings=None):
        self.sources = dict(sources)
        self.headings = headings or {}
        _require(all(re.fullmatch(r"t[0-9]+", name) for name in self.sources))
        self.hidden = {name: set(cols) for name, cols in (hidden or {}).items()}
        self.check = check
        self.loaded = {}
        self.schema = {}
        self.inspected = set()

    def __enter__(self):
        self.check()
        self.db = duckdb.connect(":memory:", config={
            "threads": 2, "memory_limit": "384MB", "temp_directory": "",
            "max_temp_directory_size": "0B", "max_expression_depth": "100",
            "python_enable_replacements": False,
            "autoinstall_known_extensions": False, "autoload_known_extensions": False,
            "allow_community_extensions": False, "allow_unsigned_extensions": False,
        })
        try:
            self.db.execute("SET enable_external_access = false")
            # Keep the inspected intermediate join order, including for three
            # tables that happen to share the same key.
            self.db.execute("SET disabled_optimizers='join_order,build_side_probe_side'")
            self.db.execute("CREATE MACRO num(v) AS " + _number("v"))
            self.db.execute("CREATE MACRO day_value(v) AS " + _date("v"))
            self.db.execute("CREATE MACRO stamp_value(v) AS " + _stamp("v"))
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

    def _load(self, table, needed):
        if table in self.loaded:
            fields = set(self.schema[table])
            required = fields if needed is None else needed & fields
            if required <= self.loaded[table]:
                return
        with pq.ParquetFile(self.sources[table]) as parquet:
            names = parquet.schema_arrow.names
            _require(names and names == [f"c{i}" for i in range(len(names))])
            self.schema[table] = names
            if needed is not None:
                names = [name for name in names if name in needed]
            self.loaded.pop(table, None)
            visible = [name for name in names if name not in self.hidden.get(table, ())]
            # count(*) needs only the row count from the Parquet metadata.
            columns = ", ".join(f"{name} VARCHAR" for name in names) or "c0 VARCHAR"
            # A cancelled earlier load may have left an incomplete table.
            self.db.execute(f"CREATE OR REPLACE TEMP TABLE {table} ({columns})")
            if not visible:
                self.db.execute(f"INSERT INTO {table} SELECT " + ",".join(["NULL"] * max(1, len(names)))
                                + " FROM range(?)", [parquet.metadata.num_rows])
            else:
                projection = ", ".join(
                    f"CASE WHEN {_filled(k)} THEN {k} END" if k in visible else "NULL"
                    for k in names
                )
                for batch in parquet.iter_batches(columns=visible, batch_size=16384, use_threads=False):
                    self._tick()
                    self.db.register("_batch", batch)
                    try:
                        self.db.execute(f"INSERT INTO {table} SELECT {projection} FROM _batch")
                    finally:
                        self.db.unregister("_batch")
        self.loaded[table] = set(names)

    def _tick(self):
        _require(time.monotonic() < self.deadline, "SQL time limit exceeded.")

    def _work(self, sql, inspect):
        try:
            plan = _Plan(self.db, sql, self.sources)
            if inspect and not plan.joins:
                return []
            if not inspect and plan.joins:
                _require(sql in self.inspected, "Review the join before executing this query.")
            for table in sorted(plan.tables):
                self._tick()
                self._load(table, plan.columns)
            self._tick()
            if inspect:
                links = []
                for join in plan.joins:
                    self._tick()
                    links.append(_link(self.db, join, self.hidden))
                if len(links) == 2:
                    self._tick()
                    _chain(self.db, plan.joins, links)
                if plan.functions & {"sum", "avg", "mean"}:
                    _require(not any(link["fanout"] for link in links), _MULTIPLIED)
                    # A unique parent amount repeated for multiple line items
                    # is also unsafe even though the key is unique on one side.
                    joined = {plan.joins[0][0]}
                    measures = _measure_sources(plan.node, self.schema)
                    for (_, _, table, _, _), link in zip(plan.joins, links, strict=True):
                        if link["repeatedLeft"]:
                            _require(joined.isdisjoint(measures), _MULTIPLIED)
                        if link["repeatedRight"]:
                            _require(table not in measures, _MULTIPLIED)
                        joined.add(table)
                return links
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
        except duckdb.OutOfMemoryException:
            raise SqlError("Query exceeds the memory limit. Use a smaller aggregation.") from None
        except duckdb.BinderException:
            raise SqlError("Check column ids, grouping and types. Use num() for arithmetic.") from None
        except (duckdb.Error, ValueError, RecursionError, KeyError, TypeError, OSError):
            # Engine diagnostics can contain file paths, fragments of data or SQL.
            raise SqlError("Invalid SELECT. Check SQL syntax and use only supported operations.") from None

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

    def inspect(self, sql):
        links = self._run(sql, True)
        if links:
            self.inspected.add(sql)
        return links

    def execute(self, sql):
        return self._run(sql, False)
