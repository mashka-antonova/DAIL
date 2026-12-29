"""Table-wide checks. Only generated technical column names enter SQL expressions."""

from server.quality.formats import WHITESPACE
from server.quality.missing import missing_matrix

MODES = ("exact", "normalized", "key", "conflict")
ALGORITHM = "DAIL Quality 1.0"
_SPACE = "[" + "".join(f"\\x{{{ord(c):x}}}" for c in WHITESPACE) + "]"


def check_revision(finding, settings):
    """Keep earlier audits usable, distinguishing only checks whose semantics changed."""
    if finding["code"] == "normalized":
        options = set(settings["normalize"])
        if "invisible" not in options and options & {"trim", "spaces"}:
            return 2
    elif finding["code"] == "rule" and finding.get("param") == "format":
        for rule in settings["rules"]:
            if rule["id"] == finding["ruleId"] and rule.get("expected") in {
                "DD/MM/YYYY",
                "MM/DD/YYYY",
            }:
                return 2
    return 1


def norm(i, options):
    ref = f"c{i}"
    if "unicode" in options:
        ref = f"nfc_normalize({ref})"
    if "invisible" in options:
        ref = f"regexp_replace({ref}, '[\\p{{Cf}}\\p{{Cc}}]', '', 'g')"
    if "spaces" in options:
        ref = f"regexp_replace({ref}, '{_SPACE}+', ' ', 'g')"
    if "trim" in options:
        ref = f"regexp_replace({ref}, '^{_SPACE}+|{_SPACE}+$', '', 'g')"
    if "case" in options:
        ref = f"lower({ref})"
    if "missing" in options:
        ref = f"if(substr(mask,{i + 1},1)='1',NULL,{ref})"
    return ref


def match(db, mode, width, settings):
    keys = settings["keys"]
    cols = keys if mode in ("key", "conflict") else list(range(width))
    excluded = 0
    table = f"g_{mode}"
    if mode == "conflict":
        fields = " or ".join(f"count(distinct c{i})>1" for i in settings["constant"])
        db.execute(f"""create table {table} as select * from g_key where grp in (
            select grp from g_key join src using (rid) group by grp having {fields})""")
    else:
        source = "src"
        if mode == "normalized" and "missing" in settings["normalize"]:
            source = "src join pattern_rows using(rid)"
        if mode == "key":
            expr = " or ".join(f"substr(mask,{i + 1},1)='1'" for i in keys)
            db.execute(f"create table missing_keys as select rid from pattern_rows where {expr}")
            source = "src anti join missing_keys using(rid)"
        terms = [norm(i, settings["normalize"]) if mode == "normalized" else f"c{i}" for i in cols]
        db.execute(f"""create table {table} as select rid,min(rid) over w grp,count(*) over w as n
             from {source} window w as(partition by {",".join(terms)}) qualify count(*) over w>1""")
    if mode in ("key", "conflict"):
        excluded = db.execute("select count(*) from missing_keys").fetchone()[0]
    # Group IDs are first source record numbers. Stable across all pages.
    db.execute(
        f"""create table sizes_{mode} as select grp,n from {table} where rid=grp order by n desc,grp"""
    )
    groups, participants = db.execute(
        f"select count(*),coalesce(sum(n),0) from sizes_{mode}"
    ).fetchone()
    return {
        "mode": mode,
        "groups": groups,
        "participants": participants,
        "repeats": participants - groups,
        "excluded": excluded,
        "columns": cols,
        "extra": 0,
    }


def calculate(db, data, settings, progress):
    from server.quality.profile import profile

    width, n = len(data["columns"]), data["rows"]
    progress("profile", 1)
    result = profile(
        db,
        data["columns"],
        settings,
        lambda done, total: progress("profile", 1 + int(60 * done / max(total, 1))),
    )
    progress("missing", 62)
    summary = missing_matrix(db, result["profiles"], n, lambda: progress("missing", 65))
    matches = {}
    findings = result["findings"]

    def issue(code, cols, k, total=n):
        if k:
            findings.append(
                {
                    "id": code,
                    "code": code,
                    "columns": cols,
                    "count": k,
                    "total": total,
                    "severity": "warning",
                }
            )

    issue("emptyRows", list(range(width)), summary["emptyRows"])
    steps = settings["steps"]

    def ensure(mode):
        if mode not in matches:
            matches[mode] = match(db, mode, width, settings)
        return matches[mode]

    for j, mode in enumerate(steps):
        if mode not in MODES:
            continue
        progress(mode, 70 + int(27 * j / len(steps)))
        if mode == "conflict":
            ensure("key")
        if mode == "normalized":
            ensure("exact")
        item = ensure(mode)
        if mode == "normalized":
            item["extra"] = item["repeats"] - matches["exact"]["repeats"]
            db.execute("""create table extra_normalized as
                select a.grp,a.n from sizes_normalized a left join sizes_exact b using(grp)
                where a.n>coalesce(b.n,1)""")
        issue(
            mode,
            item["columns"] + (settings["constant"] if mode == "conflict" else []),
            item["participants"],
            n - item["excluded"],
        )
    if "key" in matches:
        issue("missingKey", settings["keys"], matches["key"]["excluded"])
    for finding in findings:
        revision = check_revision(finding, settings)
        if revision != 1:
            finding["checkRevision"] = revision
    progress("save", 98)
    return {**result, "matches": [matches[m] for m in steps if m in MODES], "missing": summary}
