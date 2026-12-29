"""Read the same saved indexes for charts, drilldowns and protocol examples."""

from server.core.errors import Problem
from server.quality.engine import MODES
from server.quality.plan import RowFilter


def index(run, i):
    if type(i) is not int or i < 0 or i >= len(run["profiles"]):
        raise Problem("invalid")
    return i


def by_id(run, key):
    finding = next((x for x in run["findings"] if x["id"] == key), None)
    if not finding:
        raise Problem("not_found", 404)
    return finding


def checked_mode(run, mode):
    if mode not in MODES or not any(m["mode"] == mode for m in run["matches"]):
        raise Problem("not_found", 404)
    return mode


def selection(run, f):
    """Return a parameterized relation, its bindings, and columns to highlight."""
    fields = list(range(len(run["profiles"])))
    if f.finding:
        finding = by_id(run, f.finding)
        code, cols = finding["code"], finding["columns"]
        if code in MODES:
            return selection(run, RowFilter(mode=code, group=f.group, category=f.category))
        if code == "missingKey":
            return "src join missing_keys using(rid)", [], cols
        if code == "emptyRows":
            return "src where " + " and ".join(f"c{i}=''" for i in fields), [], cols
        if code == "header":
            return "src where false", [], cols
        f = RowFilter(column=cols[0], flag=f.finding)
    if f.mode:
        mode = checked_mode(run, f.mode)
        cols = fields if mode in ("exact", "normalized") else run["settings"]["keys"]
        if mode == "conflict":
            cols = cols + run["settings"]["constant"]
        src = f"src join g_{mode} using(rid)"
        if f.group is not None:
            return src + " where grp=?", [f.group], cols
        if f.category == "extra" and mode == "normalized":
            return src + " where grp in (select grp from extra_normalized)", [], cols
        return src, [], cols
    if (
        f.missingCount is not None
        or f.pattern is not None
        or f.missingAll
        or f.category == "anyMissing"
    ):
        base = "src join pattern_rows using(rid) where "
        if f.missingCount is not None:
            return base + "n=?", [f.missingCount], []
        if f.pattern is not None:
            cols = {index(run, i) for i in f.pattern}
            return (
                base + "mask=?",
                ["".join("1" if i in cols else "0" for i in fields)],
                sorted(cols),
            )
        if f.missingAll:
            cols = [index(run, i) for i in f.missingAll]
            return base + " and ".join(f"substr(mask,{i + 1},1)='1'" for i in cols), [], cols
        return base + "n>0", [], []
    if not f.model_dump(exclude_none=True):
        return "src", [], []
    i = index(run, f.column)
    if f.category == "marker" and f.value is not None:
        return f"src where c{i} in (select v from p{i} where marker=?)", [f.value], [i]
    if f.value is not None:
        return f"src where c{i}=?", [f.value], [i]
    if f.category == "distinct":
        return (
            (
                f"src where rid in (select min(rid) from src "
                f"where c{i} in (select v from p{i} where not missing) group by c{i})"
            ),
            [],
            [i],
        )
    base = f"src where c{i} in (select v from p{i} where "
    if f.flag is not None:
        condition, args = "list_contains(flags,?)", [f.flag]
    elif f.bin is not None:
        condition, args = "bin=?", [f.bin]
    elif f.format is not None:
        condition, args = "fmt=? and not missing", [f.format]
    elif f.category in ("empty", "space", "token", "service"):
        condition, args = "category=?", [f.category]
    elif f.category in ("outlier", "zero", "negative", "rare", "dominant", "long", "short"):
        condition, args = "list_contains(flags,?)", [f"c{i}_{f.category}"]
    else:
        condition = {
            "filled": "not missing",
            "missing": "missing",
            "singleton": "n=1 and not missing",
            "numeric": "num is not null and not missing",
            "repeated": "n>1 and not missing",
            None: "true",
        }.get(f.category)
        if not condition:
            raise Problem("invalid")
        args = []
    return base + condition + ")", args, [i]


def sample_ids(db, run, finding, limit=5):
    src, args, _ = selection(run, RowFilter(finding=finding["id"]))
    return [
        r[0]
        for r in db.execute(
            f"select rid from {src} order by rid limit ?", [*args, limit]
        ).fetchall()
    ]


def view_rows(db, run, view):
    src, args, highlight = selection(run, view.filter)
    sort = "s.rid" if view.sort is None else f"s.c{index(run, view.sort)}"
    order = "desc" if view.desc else "asc"
    total = db.execute(f"select count(*) from {src}", args).fetchone()[0]
    width = len(run["profiles"])
    columns = ",".join(f"s.c{i}" for i in range(width))
    page = db.execute(
        f"""select s.rid,mask,{columns}
        from (select rid from {src}) t join src s using(rid) join pattern_rows p using(rid)
        order by {sort} {order},s.rid limit ? offset ?""",
        [*args, view.limit, view.offset],
    ).fetchall()
    diff = []
    if view.filter.group is not None:
        # Compare the entire group, including participants on other pages.
        compare = ",".join(f"min(c{i})<>max(c{i})" for i in range(width))
        different = db.execute(f"select {compare} from {src}", args).fetchone()
        diff = [i for i, v in enumerate(different) if v]
    return {
        "total": total,
        "offset": view.offset,
        "different": diff,
        "highlight": highlight,
        "rows": [
            {"id": r[0], "missing": [i for i, b in enumerate(r[1]) if b == "1"], "values": r[2:]}
            for r in page
        ],
    }


def frequency(db, run, column, q, sort, desc, offset, limit):
    i = index(run, column)
    key = "v" if sort == "value" else "n"
    direction = "desc" if desc else "asc"
    source = f"from p{i} where contains(lower(v),lower(?))"
    total = db.execute("select count(*) " + source, [q]).fetchone()[0]
    values = db.execute(
        f"select v,n,missing {source} order by {key} {direction}, v limit ? offset ?",
        [q, limit, offset],
    ).fetchall()
    return {"total": total, "items": [{"value": v, "count": n, "missing": m} for v, n, m in values]}


def groups(db, run, mode, offset, limit, extra=False):
    mode = checked_mode(run, mode)
    source = f"sizes_{mode}"
    if mode == "normalized" and extra:
        source = "extra_normalized"
    count = db.execute("select count(*) from " + source).fetchone()[0]
    groups = db.execute(
        f"select grp,n from {source} order by n desc,grp limit ? offset ?", [limit, offset]
    ).fetchall()
    return {"total": count, "items": [{"group": g, "size": n, "first": g} for g, n in groups]}
