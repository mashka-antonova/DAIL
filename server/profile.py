"""Exact full-table profiles. Only batches of distinct values enter Python.

src contains immutable strings. Per-column dictionaries p0, p1, ... retain both
the exact strings and the evidence for each finding. Frequency weights preserve
all repetitions in the summary, the quantiles and the chart bins.
"""

from datetime import datetime, time
from itertools import pairwise

import pyarrow as pa

from .profile_formats import INVISIBLE, headers, identifier, recognize


def _classify(db, index, policy, on_batch):
    def canonical(value):
        trimmed = value.strip()
        return trimmed if policy["caseSensitive"] else trimmed.casefold()

    dictionary = {canonical(t): ("service", t) for t in policy["services"]}
    dictionary.update({canonical(t): ("token", t) for t in policy["tokens"]})
    include = set(policy["include"])
    region = policy["region"]
    options = []
    query = f"SELECT c{index} AS v,count(*) n FROM src GROUP BY 1"
    with db.cursor() as writer:
        writer.execute("BEGIN")
        writer.execute("""CREATE TABLE _classified(
            v VARCHAR, n BIGINT, category VARCHAR, missing BOOLEAN, marker VARCHAR,
            kind VARCHAR, fmt VARCHAR, num DOUBLE, iso VARCHAR, ambiguous BOOLEAN,
            spaces BOOLEAN, invisible BOOLEAN, folded VARCHAR, stripped VARCHAR)""")
        reader = db.sql(query).to_arrow_reader(16384)
        try:
            for batch in reader:
                on_batch()
                fields = [[] for _ in range(12)]
                for v in batch.column(0).to_pylist():
                    trimmed = v.strip()
                    if not v:
                        category, marker = "empty", None
                    elif not trimmed:
                        category, marker = "space", None
                    else:
                        category, marker = dictionary.get(canonical(v), ("filled", None))
                    missing = category in include
                    info = recognize(v, region)
                    if info.options and not missing and len(v) <= 4096:
                        # Keep a deterministic bounded list, independent of DuckDB scheduling.
                        options.append((v, info.options))
                        if len(options) > 10:
                            options = sorted(options)[:5]
                    row = (
                        category,
                        missing,
                        marker,
                        info.kind,
                        info.fmt,
                        None if missing else info.num,
                        None if missing else info.iso,
                        bool(info.options),
                        bool(trimmed and trimmed != v),
                        bool(INVISIBLE.search(v)),
                        trimmed.casefold() if trimmed and not missing else None,
                        trimmed if trimmed != v else None,
                    )
                    for values, cell in zip(fields, row, strict=True):
                        values.append(cell)
                types = [
                    pa.string(),
                    pa.bool_(),
                    pa.string(),
                    pa.string(),
                    pa.string(),
                    pa.float64(),
                    pa.string(),
                    pa.bool_(),
                    pa.bool_(),
                    pa.bool_(),
                    pa.string(),
                    pa.string(),
                ]
                arrays = [
                    pa.array(values, type=typ) for values, typ in zip(fields, types, strict=True)
                ]
                table = pa.record_batch(
                    [*batch.columns, *arrays], names=[f"a{i}" for i in range(14)]
                )
                writer.register("_batch", table)
                try:
                    writer.execute("INSERT INTO _classified FROM _batch")
                finally:
                    writer.unregister("_batch")
        finally:
            reader.close()
        writer.execute("COMMIT")
    return [{"value": v, "choices": list(choices)} for v, choices in sorted(options)[:5]]


_NUMBER_TYPES = "('integer','decimal','money','percent')"


def _infer(db, name, role):
    kinds = dict(
        db.execute("""SELECT kind,sum(n) FROM _classified
                             WHERE NOT missing GROUP BY kind""").fetchall()
    )
    invalid = kinds.pop("invalid", 0)
    if "decimal" in kinds:
        kinds["decimal"] += kinds.pop("integer", 0)
    best = max(sorted(kinds), key=lambda k: (kinds[k], k != "text"), default="unknown")
    matched = kinds.get(best, 0)
    mixed = len(kinds) > 1 or invalid > 0
    inferred = "mixed" if mixed else best
    sql = "kind=?" if best != "decimal" else "(kind=? OR kind='integer')"
    leading, distinct, filled, units, timezone_types = db.execute("""
            SELECT bool_or(fmt='000123'),count(*),sum(n),
            count(distinct CASE WHEN kind='money' THEN regexp_extract(fmt, '[€$₽£]')
                                WHEN kind IN ('integer','decimal') THEN 'number'
                                WHEN kind='percent' THEN 'percent' END),
            count(distinct fmt='ISO 8601 TZ') FILTER (WHERE iso IS NOT NULL AND kind IN ('time','datetime'))
            FROM _classified WHERE NOT missing""").fetchone()
    if role == "auto":
        if identifier(name) or leading:
            role = "id"
        elif matched and matched >= filled / 2 and best in {"date", "time", "datetime"}:
            role = "date"
        elif (
            matched and matched >= filled / 2 and best in {"integer", "decimal", "money", "percent"}
        ):
            role = "number"
        elif filled and (distinct <= 50 or distinct * 2 <= filled):
            role = "category"
        else:
            role = "text"
    return inferred, role, matched, best, sql, units > 1, timezone_types > 1


def _temporal(db, best):
    if best not in {"date", "time", "datetime"}:
        return None
    low, high = db.execute(
        "SELECT min(iso), max(iso) FROM _classified WHERE kind=?", [best]
    ).fetchone()
    if low is None:
        return None
    if best == "time":
        low_time, high_time = time.fromisoformat(low), time.fromisoformat(high)

        def seconds(t):
            return t.hour * 3600 + t.minute * 60 + t.second + t.microsecond / 1000000

        delta = seconds(high_time) - seconds(low_time)
    else:
        start = datetime.fromisoformat(low)
        end = datetime.fromisoformat(high)
        delta = (end.replace(tzinfo=None) - start.replace(tzinfo=None)).total_seconds()
    return {"min": low, "max": high, "span": f"{delta:.6f}".rstrip("0").rstrip(".") + " s"}


def _numeric(db, index, factor):
    # Re-expand weights inside DuckDB, not in the browser or a Python list.
    summary = db.execute(f"""
        SELECT count(*), min(num), max(num), avg(num), var_pop(num),
               quantile_cont(num,[0.01,0.05,0.25,0.50,0.75,0.95,0.99]),
               countif(num=0), countif(num<0)
        FROM src JOIN _classified ON c{index}=v WHERE num IS NOT NULL
    """).fetchone()
    n, lo, hi, mean, var, quantiles, zero, neg = summary
    if not n:
        return None
    p1, p5, q1, median, q3, p95, p99 = quantiles
    iqr = q3 - q1
    lower = upper = None
    if n >= 4 and iqr > 0:
        lower = q1 - factor * iqr
        upper = q3 + factor * iqr
    result = db.execute("""SELECT num FROM _classified WHERE num IS NOT NULL
                         GROUP BY num HAVING sum(n)>1 ORDER BY sum(n) DESC, num LIMIT 1""").fetchone()
    endpoints = (
        [lo, hi] if lo == hi else [lo] + [lo + (hi - lo) * (j / 10) for j in range(1, 10)] + [hi]
    )
    return {
        "n": n,
        "min": lo,
        "max": hi,
        "range": hi - lo,
        "mean": mean,
        "variance": var,
        "std": var**0.5,
        "q1": q1,
        "median": median,
        "q3": q3,
        "iqr": iqr,
        "lower": lower,
        "upper": upper,
        "p1": p1,
        "p5": p5,
        "p95": p95,
        "p99": p99,
        "mode": result[0] if result else None,
        "zero": zero,
        "negative": neg,
        "outliers": 0,
        "bins": [{"low": a, "high": b, "count": 0} for a, b in pairwise(endpoints)],
    }


def _rule(rule):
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


def _evidence(db, index, p, thresholds, best, matched_sql, rules, mixed_units, mixed_zones):
    """Flag distinct values, then derive all displayed counts from those flags."""
    findings = {}
    checks = []
    expressions = []
    args = []
    prefix = f"c{index}_"
    filled = p["filled"]
    total = filled + p["missing"]

    def flag(code, query, *params, severity="warning", param=None, base=total, rule=None):
        fid = prefix + code + ("_" + rule if rule else "")
        f = {
            "id": fid,
            "code": code,
            "columns": [index],
            "total": base,
            "severity": severity,
            "count": 0,
        }
        if param is not None:
            f["param"] = param
        if rule is not None:
            f["ruleId"] = rule
        findings[fid] = f
        expressions.append(f"CASE WHEN {query} THEN ? END")
        args.extend([*params, fid])

    if p["headerIssues"]:
        flag("header", "false", param=",".join(p["headerIssues"]))
    for code in ("empty", "space", "token", "service"):
        if p[code]:
            flag(
                code,
                "category=?",
                code,
                severity="observation" if code in ("token", "service") else "warning",
            )
    if p["missing"]:
        flag("missing", "missing")
        if p["missing"] * 100 > thresholds["missing"] * total:
            flag("highMissing", "missing", param=thresholds["missing"])
        if not filled:
            flag("emptyColumn", "missing")
    if p["distinct"] == 1:
        flag("constant", "NOT missing", severity="observation", base=filled)
    if total > 1 and p["distinct"] == total:
        flag("candidateKey", "true", severity="observation")
    if p["role"] == "id":
        flag("identifier", "NOT missing", severity="observation", base=filled)
    flag("spaces", "spaces")
    flag("invisible", "invisible")
    flag(
        "precision",
        f"NOT missing AND kind IN {_NUMBER_TYPES} AND num IS NULL AND NOT ambiguous",
        base=filled,
    )
    if mixed_units:
        flag("units", f"NOT missing AND kind IN {_NUMBER_TYPES}", base=filled)
    if mixed_zones:
        flag("timezone", "iso IS NOT NULL AND kind IN ('time','datetime')", base=filled)
    flag(
        "case",
        """folded IN (SELECT folded FROM _classified WHERE folded IS NOT NULL
            GROUP BY folded HAVING min(coalesce(stripped,v))<>max(coalesce(stripped,v)))""",
    )
    flag(
        "short",
        "NOT missing AND length(v)<?",
        thresholds["short"],
        param=thresholds["short"],
        base=filled,
    )
    flag(
        "long",
        "NOT missing AND length(v)>?",
        thresholds["long"],
        param=thresholds["long"],
        base=filled,
    )
    if p["distinct"] > 1:
        for code, op in [("rare", "<"), ("dominant", ">")]:
            if code == "rare" and p["role"] != "category":
                continue
            flag(
                code,
                f"NOT missing AND n*100{op}?",
                thresholds[code] * filled,
                base=filled,
                severity="observation",
                param=thresholds[code],
            )
    stats = p.get("stats")
    bin_sql = "NULL::INTEGER"
    if stats:
        for code, op in [("zero", "="), ("negative", "<")]:
            flag(code, f"num{op}0", base=stats["n"], severity="observation")
        if stats["lower"] is not None:
            flag(
                "outlier",
                "num<? OR num>?",
                stats["lower"],
                stats["upper"],
                base=stats["n"],
                param=thresholds["iqr"],
            )
        bin_sql = "CASE WHEN num IS NULL THEN NULL "
        for j, b in enumerate(stats["bins"][:-1]):
            bin_sql += f"WHEN num < {b['high']!r}::DOUBLE THEN {j} "
        bin_sql += f"ELSE {len(stats['bins']) - 1} END"
    flag("ambiguous", "NOT missing AND ambiguous", base=filled)
    flag("invalid", "NOT missing AND kind='invalid'", base=filled)
    flag("leading", "NOT missing AND fmt='000123'", severity="observation", base=filled)
    if p["type"] == "mixed" and p["matched"]:
        flag("mixed", f"NOT missing AND NOT ({matched_sql})", best, base=filled, param=best)
    if len(p["formats"]) > 1:
        flag(
            "mixedFormat",
            "NOT missing AND fmt<>?",
            p["formats"][0]["name"],
            base=filled,
            param=p["formats"][0]["name"],
        )
    for rule in rules:
        enabled = rule["enabled"]
        checked = total if rule["kind"] == "required" or rule["missing"] == "fail" else filled
        checks.append(
            {"id": rule["id"], "enabled": enabled, "checked": checked if enabled else 0, "count": 0}
        )
        if enabled:
            query, params = _rule(rule)
            flag(
                "rule",
                query,
                *params,
                severity=rule["severity"],
                base=checked,
                rule=rule["id"],
                param=rule["kind"],
            )
    db.execute(
        f"""CREATE TABLE p{index} AS
        SELECT v,n,category,missing,marker,fmt,num,{bin_sql} AS bin,
               list_filter([{",".join(expressions)}],lambda x:x IS NOT NULL) AS flags
        FROM _classified""",
        args,
    )
    counts = db.execute(
        f"""SELECT flag,sum(n) FROM p{index},unnest(flags) f(flag) GROUP BY flag"""
    ).fetchall()
    for fid, count in counts:
        findings[fid]["count"] = count
        if findings[fid]["code"] == "outlier":
            stats["outliers"] = count
    for check in checks:
        if check["enabled"]:
            check["count"] = findings[prefix + "rule_" + check["id"]]["count"]
    if stats:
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
                    [prefix + "outlier", stats["median"]],
                ).fetchall()
            ]
        for j, count in db.execute(
            f"SELECT bin,sum(n) FROM p{index} WHERE bin IS NOT NULL GROUP BY bin"
        ).fetchall():
            stats["bins"][j]["count"] = count
    # Keep the denominator even for zero failures. Some flags only run for
    # suitable columns (e.g. outliers). Absence of such a flag is not a pass.
    # The following aggregate conditions are evaluated above even when false.
    p["coverage"] = dict.fromkeys(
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
    p["coverage"].update(dict.fromkeys(("units", "timezone", "mixed", "mixedFormat"), filled))
    p["coverage"].update((f["code"], f["total"]) for f in findings.values() if f["code"] != "rule")
    return [f for f in findings.values() if f["count"] or f["code"] == "header"], checks


def profile(db, columns: list[str], settings: dict, progress):
    names = headers(columns, settings["style"])
    result = {"profiles": [], "findings": [], "rules": []}
    for i, name in enumerate(columns):

        def tick(done=i):
            progress(done, len(columns))

        tick()
        policy = settings["overrides"].get(str(i), settings["global"])
        options = _classify(db, i, policy, tick)
        tick()
        counts = dict(
            db.execute("SELECT category,sum(n) FROM _classified GROUP BY category").fetchall()
        )
        total = sum(counts.values())
        distinct, filled, single, lo, hi, avg = db.execute("""
            SELECT count(*),coalesce(sum(n),0),coalesce(countif(n=1),0),min(length(v)),max(length(v)),
                   sum(length(v)*n)/sum(n) FROM _classified WHERE NOT missing""").fetchone()
        kind, role, matched, best, matched_sql, mixed_units, mixed_zones = _infer(
            db, name, policy["role"]
        )
        p = {
            "index": i,
            "type": kind,
            "role": role,
            "filled": filled,
            "missing": total - filled,
            "distinct": distinct,
            "singletons": single,
            "minLength": lo,
            "maxLength": hi,
            "meanLength": avg,
            "matched": matched,
            "suggested": names[i]["suggestion"],
            "headerIssues": names[i]["warnings"],
            "ambiguous": options,
        }
        for k in ("empty", "space", "token", "service"):
            p[k] = counts.get(k, 0)
        p["tokens"] = [
            {"value": v, "count": n}
            for v, n in db.execute("""
            SELECT marker,sum(n) FROM _classified WHERE marker IS NOT NULL
            GROUP BY marker ORDER BY sum(n) DESC,marker""").fetchall()
        ]
        p["formats"] = [
            {"name": fmt, "count": n}
            for fmt, n in db.execute("""
            SELECT fmt,sum(n) FROM _classified WHERE NOT missing
            GROUP BY fmt ORDER BY sum(n) DESC,fmt""").fetchall()
        ]
        top = db.execute("""SELECT left(v,4096),n,length(v)>4096 FROM _classified
                          WHERE NOT missing ORDER BY n DESC,v LIMIT 10""").fetchall()
        p["top"] = [
            {"value": v + "…", "count": n, "truncated": True} if long else {"value": v, "count": n}
            for v, n, long in top
        ]
        p["examples"] = [item["value"] for item in p["top"][:5]]
        if role == "number" and not mixed_units:
            p["stats"] = _numeric(db, i, settings["thresholds"]["iqr"])
        if role == "date" and not mixed_zones:
            p["time"] = _temporal(db, best)
        tick()
        rules = (
            [r for r in settings["rules"] if r["column"] == i]
            if "rules" in settings["steps"]
            else []
        )
        findings, checks = _evidence(
            db, i, p, settings["thresholds"], best, matched_sql, rules, mixed_units, mixed_zones
        )
        db.execute("DROP TABLE _classified")
        result["profiles"].append(p)
        result["findings"].extend(findings)
        result["rules"].extend(checks)
        progress(i + 1, len(columns))
    return result
