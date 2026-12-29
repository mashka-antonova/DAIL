"""Validate DuckDB's parsed SELECT tree before any expressions are bound.

Only canonical table and column identifiers from this module may enter
the SQL templates that measure the size of joins.
"""

import json
import re
from typing import Any, NamedTuple

import duckdb

SqlNode = dict[str, Any]


class Join(NamedTuple):
    left: str
    left_key: str
    right: str
    right_key: str
    kind: str


class SqlError(Exception):
    """Only these fixed, non-sensitive errors are suitable for the next turn."""


def require(ok, message="Unsupported SQL. Use a single read-only SELECT on the supplied tables."):
    if not ok:
        raise SqlError(message)


AGGREGATES = frozenset(
    """
    count count_star countif count_if sum avg mean min max median mode quantile quantile_cont
    quantile_disc stddev stddev_pop stddev_samp var_pop var_samp variance corr covar_pop covar_samp
    regr_slope regr_intercept regr_r2 bool_and bool_or any_value first last
""".split()
)
FUNCTIONS = AGGREGATES | frozenset(
    """
    row row_number rank dense_rank percent_rank cume_dist lag lead ntile first_value last_value
    + - * / // % ** ^ || ~~ !~~ ~~* !~~* abs round floor ceil ceiling sqrt pow power exp log ln
    sign trunc greatest least nullif if num day_value trim ltrim rtrim upper lower length
    left right substr substring contains starts_with ends_with year month day hour minute second stamp_value
    quarter week dayofweek isodow dayname monthname date_diff datediff date_part date_trunc
    strftime to_years to_months to_days
""".split()
)
TYPES = frozenset(
    "varchar string text decimal numeric bigint int integer smallint float double "
    "real bool boolean date timestamp datetime time interval".split()
)
CLASSES = frozenset(
    "FUNCTION WINDOW COLUMN_REF CONSTANT STAR TYPE CAST CASE COMPARISON "
    "CONJUNCTION OPERATOR BETWEEN".split()
)


def _check_function(node: SqlNode, functions: set[str]) -> None:
    is_type = node["class"] == "TYPE"
    name = node.get("type_name" if is_type else "function_name", "").lower()
    require(
        name in (TYPES if is_type else FUNCTIONS) and len(node["qualified_name"]["path"]) == 1,
        "Unsupported function or cast. Use only scalar and aggregate functions from the guide.",
    )
    if is_type:
        return
    functions.add(name)
    args = node.get("arguments", [])
    if name == "||":
        # Allow 'Group ' || trim(c1) but never two unbounded expressions.
        literals = (arg.get("expression", {}).get("literal", {}) for arg in args)
        require(
            len(args) == 2
            and any(
                item.get("kind") == "STRING" and len(item.get("text", "")) <= 64
                for item in literals
            ),
            "For group labels use a column directly or add a short literal prefix.",
        )
    if name in {"min", "max", "first", "last"}:
        require(len(args) == 1)


def _expression(value, functions: set[str]) -> None:
    """Check all nested expressions, including window clauses and FILTER."""
    if isinstance(value, list):
        for item in value:
            _expression(item, functions)
        return
    if not isinstance(value, dict):
        return
    cls = value.get("class")
    require(
        cls is None or cls in CLASSES,
        "Unsupported expression. Use a CTE instead of a scalar subquery.",
    )
    require("from_table" not in value and "table_name" not in value)
    if cls in {"FUNCTION", "WINDOW", "TYPE"}:
        _check_function(value, functions)
    if cls == "STAR":
        require(
            set(value)
            <= {"class", "type", "relation_name", "query_location", "query_location_length"}
        )
    if cls == "COLUMN_REF":
        require(1 <= len(value["column_names"]) <= 2)
    if cls == "OPERATOR":
        require(
            value["type"]
            in {
                "OPERATOR_IS_NULL",
                "OPERATOR_IS_NOT_NULL",
                "OPERATOR_NOT",
                "OPERATOR_COALESCE",
                "COMPARE_IN",
                "COMPARE_NOT_IN",
                "OPERATOR_TRY",
            }
        )
    for child in value.values():
        _expression(child, functions)


_JOIN_RULE = (
    "Use one or two direct INNER or LEFT JOINs of different base tables, "
    "each on one qualified equality such as t1.c0 = t2.c1."
)


def walk(value, *, skip=()):
    """Yield expression nodes in order, ignoring the specified subtrees."""
    if isinstance(value, dict):
        yield value
        for key, child in value.items():
            if key not in skip:
                yield from walk(child, skip=skip)
    elif isinstance(value, list):
        for child in value:
            yield from walk(child, skip=skip)


def _projection(tree: SqlNode) -> set[str] | None:
    """Keep canonical fields used anywhere, including predicates and join keys.

    Wildcards, whole-row references, computed aliases and positional queries
    fall back to the full schema. Never infer columns from raw SQL substrings.
    """
    columns = set()
    for expr in walk(tree):
        if expr.get("class") == "STAR":
            return None
        if expr.get("class") == "COLUMN_REF":
            column = expr["column_names"][-1].lower()
            if not re.fullmatch(r"c[0-9]+", column):
                return None
            columns.add(column)
    return columns


class QueryPlan:
    """Check scopes and collect only canonical names, never arbitrary SQL fragments."""

    def __init__(self, db: duckdb.DuckDBPyConnection, sql: str, allowed):
        self.allowed = allowed
        self.tables: set[str] = set()
        self.joins: list[Join] = []
        self.functions: set[str] = set()
        require(isinstance(sql, str) and 0 < len(sql) <= 8000 and "\x00" not in sql)
        statements = db.extract_statements(sql)
        require(len(statements) == 1 and statements[0].type == duckdb.StatementType.SELECT)
        tree = json.loads(
            db.execute(
                "SELECT json_serialize_sql(?, skip_null:=true, skip_empty:=true, skip_default:=true)",
                [sql],
            ).fetchone()[0]
        )
        require(not tree["error"] and len(tree["statements"]) == 1)
        self.node = tree["statements"][0]["node"]
        self._query(self.node, set())
        require(len(self.tables) == len(self.joins) + 1, _JOIN_RULE)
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

    def _query(self, node: SqlNode, known: set[str]) -> None:
        require(node["type"] == "SELECT_NODE")
        require(len(node.get("group_sets", [])) <= 1 and len(node.get("select_list", [])) <= 40)
        scope = known.copy()
        for cte in node["cte_map"].get("map", []):
            name = cte["key"].lower()
            require(name and name not in scope and name not in self.allowed)
            self._query(cte["value"]["query_node"], scope)
            scope.add(name)
        source = node["from_table"]
        if source["type"] == "SUBQUERY":
            self._query(source["subquery"]["node"], scope)
        elif source["type"] == "JOIN":
            self._join(source)
        else:
            self._base(source, scope)
        _expression(
            {key: value for key, value in node.items() if key not in {"cte_map", "from_table"}},
            self.functions,
        )

    def _base(self, source: SqlNode, scope: set[str]) -> tuple[str, str]:
        require(
            source["type"] == "BASE_TABLE"
            and set(source)
            <= {
                "type",
                "alias",
                "table_name",
                "qualified_name",
                "query_location",
                "query_location_length",
            }
            and len(source["qualified_name"]["path"]) == 1
        )
        table = source["table_name"].lower()
        if table not in scope:
            require(table in self.allowed, "Unknown table. Use only supplied table ids.")
            self.tables.add(table)
        return table, source.get("alias", table).lower()

    def _join(self, node: SqlNode) -> None:
        # A single left-deep tree. Each new table must connect to exactly one
        # previous table with an equality of two original, qualified columns.
        require(not self.joins, _JOIN_RULE)
        edges = []
        while node["type"] == "JOIN":
            require(
                len(edges) < 2
                and node["ref_type"] == "REGULAR"
                and node["join_type"] in {"INNER", "LEFT"}
                and not node.get("alias")
                and node["right"]["type"] == "BASE_TABLE",
                _JOIN_RULE,
            )
            edges.append(node)
            node = node["left"]
        table, alias = self._base(node, set())
        aliases = {alias: table}
        for edge in reversed(edges):
            right, right_alias = self._base(edge["right"], set())
            require(right_alias not in aliases and right not in aliases.values(), _JOIN_RULE)
            test = edge.get("condition", {})
            require(test.get("type") == "COMPARE_EQUAL", _JOIN_RULE)
            keys = {}
            for expr in (test["left"], test["right"]):
                require(
                    expr["class"] == "COLUMN_REF" and len(expr["column_names"]) == 2, _JOIN_RULE
                )
                alias, col = (s.lower() for s in expr["column_names"])
                require(re.fullmatch(r"c[0-9]+", col), _JOIN_RULE)
                keys[alias] = col
            require(len(keys) == 2 and right_alias in keys, _JOIN_RULE)
            right_key = keys.pop(right_alias)
            left_alias, left_key = keys.popitem()
            require(left_alias in aliases, _JOIN_RULE)
            self.joins.append(
                Join(aliases[left_alias], left_key, right, right_key, edge["join_type"])
            )
            aliases[right_alias] = right
