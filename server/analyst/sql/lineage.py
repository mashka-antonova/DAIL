"""Track which base tables supply a SUM or AVG after projections and grouping.

For example, the amount of an order still belongs to the order after renaming
or casting it. Summing that amount once per item would count the order twice.
"""

from collections.abc import Sequence

from server.analyst.sql.plan import AGGREGATES, SqlNode, walk

MEASURE_FUNCTIONS = frozenset({"sum", "avg", "mean"})
# Each visible field can draw its value from more than one base table.
Fields = dict[str, set[str]]
Scope = dict[str, Fields]


def measure_sources(node: SqlNode, schema: dict[str, list[str]]) -> set[str]:
    """Collect single-source amounts in all scopes, including nested queries."""
    tables = {table: {col: {table} for col in fields} for table, fields in schema.items()}
    measures: set[str] = set()
    _scan(node, tables, measures)
    return measures


def _scan(query: SqlNode, known: Scope, measures: set[str], labels: Sequence[str] = ()) -> Fields:
    # Each CTE sees its predecessors, but cannot leak names into outer scopes.
    scope = known.copy()
    for cte in query["cte_map"].get("map", []):
        entry = cte["value"]
        scope[cte["key"].lower()] = _scan(
            entry["query_node"], scope, measures, entry.get("aliases", [])
        )

    bindings = _bindings(query["from_table"], scope, measures)
    for expr in walk(query, skip={"cte_map", "from_table"}):
        if expr.get("function_name", "").lower() in MEASURE_FUNCTIONS:
            sources = _origin(expr.get("arguments"), bindings)
            if len(sources) == 1:
                measures.update(sources)

    projection = _Projection(query, bindings, labels)
    return projection.output_fields()


def _bindings(source: SqlNode, known: Scope, measures: set[str]) -> Scope:
    """Map table aliases in this FROM clause to their available fields."""
    if source["type"] == "JOIN":
        return _bindings(source["left"], known, measures) | _bindings(
            source["right"], known, measures
        )
    if source["type"] == "SUBQUERY":
        columns = _scan(
            source["subquery"]["node"], known, measures, source.get("column_name_alias", [])
        )
        return {source.get("alias", "").lower(): columns}
    name = source["table_name"].lower()
    return {source.get("alias", name).lower(): known[name]}


def _origin(value, bindings: Scope, *, grouping: bool = False) -> set[str]:
    # A condition on order status does not make an item cost an order-level amount.
    skip = () if grouping else {"filter", "when_expr", "order_bys"}
    sources = set()
    for ref in walk(value, skip=skip):
        if grouping and ref.get("class") == "WINDOW":
            # Row numbers can distinguish lines even if the remaining values match.
            return set()
        if ref.get("class") != "COLUMN_REF":
            continue
        columns = ref["column_names"]
        for alias, fields in bindings.items():
            if len(columns) == 1 or alias == columns[0].lower():
                sources.update(fields.get(columns[-1].lower(), ()))
    return sources


class _Projection:
    """Track selected values separately from keys that can collapse repeated rows."""

    def __init__(self, query: SqlNode, bindings: Scope, labels: Sequence[str]):
        self.query = query
        self.bindings = bindings
        self.labels = labels
        self.values: Fields = {}
        self.keys: Fields = {}
        self.automatic: list[set[str]] = []
        for field in query["select_list"]:
            if field.get("class") == "STAR":
                self._expand_star(field.get("relation_name", "").lower())
            else:
                name = field.get("alias") or field.get("column_names", [""])[-1]
                self._append(
                    name, _origin(field, bindings), _origin(field, bindings, grouping=True), field
                )

    def _expand_star(self, qualifier: str) -> None:
        for alias, fields in self.bindings.items():
            if not qualifier or qualifier == alias:
                for column, tables in fields.items():
                    self._append(column, tables, tables)

    def _append(
        self, name: str, sources: set[str], keys: set[str], expression: SqlNode | None = None
    ) -> None:
        position = len(self.values)
        name = (self.labels[position] if position < len(self.labels) else name).lower()
        label = name
        index = 0
        while label in self.values:
            index += 1
            label = f"{name}_{index}"
        self.values[label] = sources
        self.keys[label] = keys
        if self.query.get("aggregate_handling") == "FORCE_AGGREGATES" and not any(
            part.get("function_name", "").lower() in AGGREGATES for part in walk(expression)
        ):
            self.automatic.append(keys)

    def _group_key(self, expr: SqlNode) -> set[str]:
        literal = expr.get("literal", {})
        if literal.get("kind") == "INTEGER":
            index = int(literal["text"]) - 1
            return list(self.keys.values())[index] if 0 <= index < len(self.keys) else set()
        sources = _origin(expr, self.bindings, grouping=True)
        if not sources and expr.get("class") == "COLUMN_REF" and len(expr["column_names"]) == 1:
            return self.keys.get(expr["column_names"][0].lower(), set())
        return sources

    def _groups(self):
        if self.query.get("group_expressions"):
            yield [self._group_key(expr) for expr in self.query["group_expressions"]]
        elif self.automatic:
            yield self.automatic
        for modifier in self.query.get("modifiers", []):
            if modifier["type"] == "DISTINCT_MODIFIER":
                targets = modifier.get("distinct_on_targets")
                yield (
                    [self._group_key(expr) for expr in targets]
                    if targets
                    else list(self.keys.values())
                )

    def output_fields(self) -> Fields:
        # DISTINCT(order, amount, item) can still repeat the order amount.
        # Retire a source only if the entire grouping key consists of its fields.
        output = self.values
        for group in self._groups():
            if group and all(group) and len(set.union(*group)) == 1:
                output = {label: sources - group[0] for label, sources in output.items()}
        return output
