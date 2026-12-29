"""Build the predicates and count findings from their persisted row flags."""

from duckdb import DuckDBPyConnection

_NUMBER_TYPES = "('integer','decimal','money','percent')"


def _rule(rule: dict) -> tuple[str, list]:
    """Return a predicate over a dictionary row. User data is bound separately."""
    kind = rule["kind"]
    if kind == "required":
        return "missing", []
    args = []
    if kind == "unique":
        violation = "n>1"
    elif kind == "allowed":
        violation = "NOT list_contains(?,v)"
        args = [rule["values"]]
    elif kind == "type":
        expected = rule["expected"]
        if expected == "text":
            violation = "false"
        elif expected == "decimal":
            violation = "kind NOT IN ('integer','decimal')"
        else:
            violation = "kind<>?"
            args = [expected]
    elif kind == "format":
        violation = "fmt<>?"
        args = [rule["expected"]]
        if rule["expected"] in {"DD/MM/YYYY", "MM/DD/YYYY"}:
            # The regional preference selects a reading, not the only valid format.
            # A valid slash date also admits the other order iff the day is <= 12.
            # Equal day/month values (02/02) are unambiguous but fit both rules.
            violation = (
                "fmt NOT IN ('DD/MM/YYYY','MM/DD/YYYY','DD/MM | MM/DD')"
                " OR (fmt<>? AND fmt<>'DD/MM | MM/DD' AND substr(iso,9,2)>'12')"
            )
        elif rule["expected"] in {"1234.56", "1234,56", "1.234", "1,234"}:
            violation += " AND NOT (fmt='1,234 | 1.234' AND contains(v,?))"
            args.append("," if "," in rule["expected"] else ".")
    else:
        target = "length(v)" if kind == "length" else "num"
        op = "=" if rule.get("exclusive") else ""
        conditions = [f"{target} IS NULL"]
        for bound, operator in (("low", "<"), ("high", ">")):
            if bound in rule and (kind, bound) not in {("max", "low"), ("min", "high")}:
                conditions.append(f"{target}{operator}{op}?")
                args.append(rule[bound])
        violation = " OR ".join(conditions)
    if rule["missing"] == "ignore":
        return f"NOT missing AND ({violation})", args
    return f"missing OR ({violation})", args


class _ColumnChecks:
    """Collect SQL predicates in the same order as their bound parameters."""

    def __init__(self, column: dict, thresholds: dict):
        self.column = column
        self.thresholds = thresholds
        self.filled = column["filled"]
        self.stats = column.get("stats")
        self.index = column["index"]
        self.prefix = f"c{self.index}_"
        self.total = column["filled"] + column["missing"]
        self.findings: dict[str, dict] = {}
        self.checks: list[dict] = []
        self.expressions: list[str] = []
        self.args: list = []

    def flag(
        self,
        code: str,
        query: str,
        *params,
        severity: str = "warning",
        param=None,
        base: int | None = None,
        rule: str | None = None,
    ) -> None:
        fid = self.prefix + code + ("_" + rule if rule else "")
        finding = {
            "id": fid,
            "code": code,
            "columns": [self.index],
            "total": self.total if base is None else base,
            "severity": severity,
            "count": 0,
        }
        if param is not None:
            finding["param"] = param
        if rule is not None:
            finding["ruleId"] = rule
        self.findings[fid] = finding
        self.expressions.append(f"CASE WHEN {query} THEN ? END")
        self.args.extend(params)
        self.args.append(fid)

    def add_basics(self) -> None:
        column, thresholds = self.column, self.thresholds
        total, filled = self.total, self.filled
        if column["headerIssues"]:
            self.flag("header", "false", param=",".join(column["headerIssues"]))
        for code in ("empty", "space", "token", "service"):
            if column[code]:
                self.flag(
                    code,
                    "category=?",
                    code,
                    severity="observation" if code in ("token", "service") else "warning",
                )
        if column["missing"]:
            self.flag("missing", "missing")
            if column["missing"] * 100 > thresholds["missing"] * total:
                self.flag("highMissing", "missing", param=thresholds["missing"])
            if not filled:
                self.flag("emptyColumn", "missing")
        if column["distinct"] == 1:
            self.flag("constant", "NOT missing", severity="observation", base=filled)
        if total > 1 and column["distinct"] == total:
            self.flag("candidateKey", "true", severity="observation")
        if column["role"] == "id":
            self.flag("identifier", "NOT missing", severity="observation", base=filled)
        self.flag("spaces", "spaces")
        self.flag("invisible", "invisible")

    def add_units(self, mixed_units: bool, mixed_zones: bool) -> None:
        filled = self.filled
        self.flag(
            "precision",
            f"NOT missing AND kind IN {_NUMBER_TYPES} AND num IS NULL AND NOT ambiguous",
            base=filled,
        )
        if mixed_units:
            self.flag("units", f"NOT missing AND kind IN {_NUMBER_TYPES}", base=filled)
        if mixed_zones:
            self.flag("timezone", "iso IS NOT NULL AND kind IN ('time','datetime')", base=filled)

    def add_distribution(self) -> None:
        column, thresholds = self.column, self.thresholds
        filled = column["filled"]
        self.flag(
            "case",
            """folded IN (SELECT folded FROM _classified WHERE folded IS NOT NULL
                GROUP BY folded HAVING min(coalesce(stripped,v))<>max(coalesce(stripped,v)))""",
        )
        self.flag(
            "short",
            "NOT missing AND length(v)<?",
            thresholds["short"],
            param=thresholds["short"],
            base=filled,
        )
        self.flag(
            "long",
            "NOT missing AND length(v)>?",
            thresholds["long"],
            param=thresholds["long"],
            base=filled,
        )
        if column["distinct"] > 1:
            for code, op in [("rare", "<"), ("dominant", ">")]:
                if code == "rare" and column["role"] != "category":
                    continue
                self.flag(
                    code,
                    f"NOT missing AND n*100{op}?",
                    thresholds[code] * filled,
                    base=filled,
                    severity="observation",
                    param=thresholds[code],
                )

    def add_numeric(self) -> None:
        stats = self.stats
        if not stats:
            return
        for code, op in [("zero", "="), ("negative", "<")]:
            self.flag(code, f"num{op}0", base=stats["n"], severity="observation")
        if stats["lower"] is not None:
            self.flag(
                "outlier",
                "num<? OR num>?",
                stats["lower"],
                stats["upper"],
                base=stats["n"],
                param=self.thresholds["iqr"],
            )

    def add_formats(self, best: str) -> None:
        column = self.column
        filled = column["filled"]
        matched_sql = "(kind=? OR kind='integer')" if best == "decimal" else "kind=?"
        self.flag("ambiguous", "NOT missing AND ambiguous", base=filled)
        self.flag("invalid", "NOT missing AND kind='invalid'", base=filled)
        self.flag("leading", "NOT missing AND fmt='000123'", severity="observation", base=filled)
        if column["type"] == "mixed" and column["matched"]:
            self.flag(
                "mixed", f"NOT missing AND NOT ({matched_sql})", best, base=filled, param=best
            )
        if len(column["formats"]) > 1:
            self.flag(
                "mixedFormat",
                "NOT missing AND fmt<>?",
                column["formats"][0]["name"],
                base=filled,
                param=column["formats"][0]["name"],
            )

    def add_rules(self, rules: list[dict]) -> None:
        total, filled = self.total, self.filled
        for rule in rules:
            enabled = rule["enabled"]
            checked = total if rule["kind"] == "required" or rule["missing"] == "fail" else filled
            self.checks.append(
                {
                    "id": rule["id"],
                    "enabled": enabled,
                    "checked": checked if enabled else 0,
                    "count": 0,
                }
            )
            if enabled:
                query, params = _rule(rule)
                self.flag(
                    "rule",
                    query,
                    *params,
                    severity=rule["severity"],
                    base=checked,
                    rule=rule["id"],
                    param=rule["kind"],
                )

    def persist(self, db: DuckDBPyConnection) -> None:
        stats = self.stats
        bin_sql = _bin_expression(stats)
        db.execute(
            f"""CREATE TABLE p{self.index} AS
            SELECT v,n,category,missing,marker,fmt,num,{bin_sql} AS bin,
                   list_filter([{",".join(self.expressions)}],lambda x:x IS NOT NULL) AS flags
            FROM _classified""",
            self.args,
        )
        counts = db.execute(
            f"""SELECT flag, sum(n) FROM (SELECT unnest(flags) AS flag, n FROM p{self.index}) GROUP BY flag"""
        ).fetchall()
        for fid, count in counts:
            self.findings[fid]["count"] = count
            if stats and self.findings[fid]["code"] == "outlier":
                stats["outliers"] = count
        for check in self.checks:
            if check["enabled"]:
                check["count"] = self.findings[self.prefix + "rule_" + check["id"]]["count"]

    def summarize(self) -> tuple[list[dict], list[dict]]:
        column = self.column
        total, filled = self.total, column["filled"]
        # Keep the denominator even for zero failures. Some flags only run for
        # suitable columns (e.g. outliers). Absence of such a flag is not a pass.
        # The following aggregate conditions are evaluated above even when false.
        column["coverage"] = dict.fromkeys(
            (
                "header",
                "empty",
                "space",
                "token",
                "service",
                "missing",
                "highMissing",
                "emptyColumn",
                "constant",
                "candidateKey",
                "identifier",
            ),
            total,
        )
        column["coverage"].update(
            dict.fromkeys(("units", "timezone", "mixed", "mixedFormat"), filled)
        )
        column["coverage"].update(
            (f["code"], f["total"]) for f in self.findings.values() if f["code"] != "rule"
        )
        return [
            f for f in self.findings.values() if f["count"] or f["code"] == "header"
        ], self.checks


def _bin_expression(stats: dict | None) -> str:
    """Each interior boundary belongs to the bin on its right."""
    if not stats:
        return "NULL::INTEGER"
    bins = stats["bins"]
    branches = " ".join(
        f"WHEN num < {interval['high']!r}::DOUBLE THEN {i}" for i, interval in enumerate(bins[:-1])
    )
    return f"CASE WHEN num IS NULL THEN NULL {branches} ELSE {len(bins) - 1} END"


def _update_distribution(db: DuckDBPyConnection, index: int, stats: dict) -> None:
    if stats["lower"] is not None:
        stats["whiskerMin"], stats["whiskerMax"] = db.execute(
            f"SELECT min(num), max(num) FROM p{index} WHERE num BETWEEN ? AND ?",
            [stats["lower"], stats["upper"]],
        ).fetchone()
        stats["outlierExamples"] = [
            value
            for (value,) in db.execute(
                f"""SELECT num FROM p{index} WHERE list_contains(flags,?)
                ORDER BY abs(num-?) DESC, num LIMIT 10""",
                [f"c{index}_outlier", stats["median"]],
            ).fetchall()
        ]
    for j, count in db.execute(
        f"SELECT bin,sum(n) FROM p{index} WHERE bin IS NOT NULL GROUP BY bin"
    ).fetchall():
        stats["bins"][j]["count"] = count


def apply_checks(
    db: DuckDBPyConnection,
    column: dict,
    thresholds: dict,
    rules: list[dict],
    *,
    best: str,
    mixed_units: bool,
    mixed_zones: bool,
) -> tuple[list[dict], list[dict]]:
    """Record every check once, including its denominator and evidence for drill-down."""
    checks = _ColumnChecks(column, thresholds)
    checks.add_basics()
    checks.add_units(mixed_units, mixed_zones)
    checks.add_distribution()
    checks.add_numeric()
    checks.add_formats(best)
    checks.add_rules(rules)
    checks.persist(db)
    if checks.stats:
        _update_distribution(db, column["index"], checks.stats)
    return checks.summarize()
