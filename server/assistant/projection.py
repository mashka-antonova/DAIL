"""Build the set of disclosure-safe facts allowed in a table-level request."""

import json
import math
from collections import Counter

from server.core.errors import Problem
from server.preparation.transforms import difference
from server.projects.dictionary import alias

FINDINGS = {
    "header",
    "empty",
    "space",
    "token",
    "service",
    "missing",
    "highMissing",
    "emptyColumn",
    "emptyRows",
    "constant",
    "candidateKey",
    "identifier",
    "spaces",
    "invisible",
    "case",
    "short",
    "long",
    "negative",
    "zero",
    "mixed",
    "mixedFormat",
    "invalid",
    "ambiguous",
    "units",
    "timezone",
    "precision",
    "rare",
    "dominant",
    "leading",
    "outlier",
    "rule",
    "exact",
    "normalized",
    "key",
    "conflict",
    "missingKey",
}
MODES = {"exact", "normalized", "key", "conflict"}
STATISTICS = ("mean", "median", "std", "q1", "q3", "iqr")


class Counts:
    """Suppress cells and complements of 1–4, including secondary disclosure.

    For each bundle (counts, bases and all parts of a partition), track signed
    subset sums. Reject the entire bundle if adding it would reveal a count of
    1–4 by subtraction. On overflow, withhold additional metrics, never sample.
    """

    def __init__(self, total):
        self.total = total
        self.sums = {0, total, -total}
        self.hidden = False

    def allow(self, *values):
        sums = self.sums
        for n in values:
            if not isinstance(n, int) or n < 0:
                self.hidden = True
                return False
            if n == 0:
                continue
            if any(n + k in sums or n - k in sums for k in range(1, 5)):
                self.hidden = True
                return False
            # The table denominator is shared. Equal-sized subgroups, on the
            # other hand, can be separate parts of the very same partition.
            if n != self.total:
                sums = sums | {v + n for v in sums} | {v - n for v in sums}
                if len(sums) > 8192:
                    self.hidden = True
                    return False
        self.sums = sums
        return True


class Projection:
    def __init__(self, data, fields, body):
        self.groups = set(body.groups)
        self.rows = data["rows"]
        self.selected = {int(f["columnId"][1:]) for f in fields}
        self.whole = len(self.selected) == len(data["columns"])
        self.protected = set(data["sensitiveColumns"]) | {
            int(f["columnId"][1:])
            for f in fields
            if "identifier" in (f["suggestion"], f["card"]["semantic"])
        }
        self.counts = Counts(self.rows)
        self.facts = []
        self.warnings = set()
        self.operations = set()
        if "size" in self.groups:
            if self.counts.allow(self.rows):
                self.add("rows", self.rows)
            if self.whole:
                self.add("columns", len(fields))

    def add(self, metric, value, total=None, i=None, **extra):
        if len(self.facts) >= 100:
            self.warnings.add("truncated")
            return
        fact = {"id": f"f{len(self.facts) + 1}", "metric": metric, "value": value, **extra}
        if i is not None:
            fact["column"] = alias(i)
        if total is not None:
            fact["total"] = total
            if total:
                fact["percent"] = round(100 * value / total, 4)
        self.facts.append(fact)

    def ratio(self, key, value, total, i=None, **extra):
        if self.counts.allow(value, total, total - value):
            self.add(key, value, total, i, **extra)
            return True
        return False

    def stats(self, profile, i, prefix=""):
        stats = profile.get("stats")
        if not stats:
            return
        if (
            i in self.protected
            or profile["role"] != "number"
            or stats["n"] < 5
            or profile["distinct"] < 5
            or stats["min"] == stats["max"]
            or not self.counts.allow(stats["n"], self.rows - stats["n"])
        ):
            self.warnings.add("withheldStats")
            return
        for key in STATISTICS:
            value = stats.get(key)
            if value is not None and math.isfinite(value):
                # Do not expose a quantile when either tail represents a small group.
                if (
                    value in (stats["min"], stats["max"])
                    or (key == "median" and stats["n"] < 10)
                    or (key in {"q1", "q3", "iqr"} and stats["n"] < 20)
                ):
                    self.warnings.add("withheldStats")
                else:
                    self.add(prefix + key, value, i=i)

    def audit(self, run, focus):
        need = self.groups & {"missing", "quality", "statistics", "duplicates"}
        if not run:
            if need:
                self.warnings.add("noAudit")
            return None
        if "missing" in need and self.whole:
            self.ratio("complete_rows", run["missing"]["complete"], self.rows)
        if "duplicates" in need:
            if self.whole:
                for m in run["matches"]:
                    n = self.rows - m["excluded"]
                    if m["mode"] in MODES and self.counts.allow(
                        n,
                        m["participants"],
                        m["groups"],
                        m["repeats"],
                        n - m["participants"],
                        m["excluded"],
                    ):
                        self.add("duplicate_participants", m["participants"], n, code=m["mode"])
                        self.add("duplicate_repeats", m["repeats"], n, code=m["mode"])
                        self.add("duplicate_groups", m["groups"], code=m["mode"])
                if not run["matches"]:
                    self.warnings.add("noDuplicatesCheck")
            else:
                self.warnings.add("subset")
        for i in sorted(self.selected):
            p = run["profiles"][i]
            if "missing" in need:
                self.ratio("missing", p["missing"], self.rows, i)
            if "quality" in need:
                self.ratio("distinct", p["distinct"], p["filled"], i)
            if "statistics" in need:
                self.stats(p, i)
        finding = None
        included = []
        for f in run["findings"]:
            code = f["code"]
            if code not in FINDINGS or not set(f["columns"]).issubset(self.selected):
                continue
            group = (
                "duplicates"
                if code in MODES | {"missingKey"}
                else "missing"
                if code
                in {
                    "empty",
                    "space",
                    "token",
                    "service",
                    "missing",
                    "highMissing",
                    "emptyColumn",
                    "emptyRows",
                }
                else "quality"
            )
            if group not in need or (group == "duplicates" and not self.whole):
                continue
            if not self.counts.allow(f["count"], f["total"], f["total"] - f["count"]):
                continue
            if focus == f["id"]:
                finding = code
            if group == "quality":
                included.append(f)
                if code != "header":
                    self.add("issue_rows", f["count"], f["total"], f["columns"][0], code=code)
        for key, allowed in (
            ("severity", {"error", "warning", "observation"}),
            ("status", {"review", "accepted", "deferred", "confirmed"}),
        ):
            values = Counter(f[key] for f in included if f.get(key) in allowed)
            if values and self.counts.allow(len(included), *values.values()):
                for label, count in sorted(values.items()):
                    self.add("shared_issues_by_" + key, count, len(included), code=label)
        return finding

    def answer(self, entry):
        if "answer" not in self.groups:
            return
        spec, result = entry["spec"], entry["result"]
        if not result:
            raise Problem("invalid")
        measure = spec["measure"]
        i = int(measure[1:]) if measure else None
        fields = [spec["group"], measure, *(f["column"] for f in spec["filters"])]
        if any(int(f[1:]) not in self.selected for f in fields if f):
            self.warnings.add("answerSubset")
            return
        metric = spec["metric"]
        # Never pass filters, group labels, dates, source SQL or extrema.
        if i in self.protected or metric in ("min", "max", "rows") or result["precisionWarning"]:
            self.warnings.add("withheldStats")
            return
        may_share = self.counts.allow(result["matched"], result["valid"])
        if not may_share:
            return

        def append(row, group=None):
            value = row["value"]
            n = row["valid"]
            if value is None or n < (10 if metric == "median" else 5):
                self.warnings.add("withheldStats")
                return
            if metric not in ("distinct", "count") and row["distinct"] < 5:
                self.warnings.add("withheldStats")
                return
            if metric == "distinct" and not self.counts.allow(value):
                return
            self.add("answer_" + metric, value, i=i, **({"group": group} if group else {}))

        groups = result["groups"]
        # Share a partition only as a whole. Omitting its total alone is not enough.
        if groups and (
            len(groups) != result["groupCount"]
            or not self.counts.allow(*(v for g in groups for v in (g["count"], g["valid"])))
        ):
            self.warnings.add("withheldGroups")
            groups = []
        if not groups:
            append(result)
        else:
            for idx, g in enumerate(groups, 1):
                append(g, f"group_{idx:02d}")

    def study(self, runs):
        found = False
        for run in runs:
            r = run["result"]
            field = r.get("columnId")
            if not field or int(field[1:]) not in self.selected:
                continue
            i = int(field[1:])
            if run["kind"] == "preview" and "comparison" in self.groups:
                self.operations.add("trim_text")
                if self.counts.allow(r["changedRows"], r["changedCells"], r["newEmpty"], self.rows):
                    self.add("preview_changed_rows", r["changedRows"], self.rows, i)
                    self.add("preview_changed_cells", r["changedCells"], i=i)
            if run["kind"] != "counts" or "counts" not in self.groups:
                continue
            found = True
            groups = [("group_" + chr(65 + j), c["count"]) for j, c in enumerate(r["categories"])]
            groups.extend([("other", r["other"]), ("missing", r["missing"])])
            if not self.counts.allow(r["total"], r["excluded"], *(k for _, k in groups)):
                continue
            method = ("trim" if r["trim"] else "raw") + ("_unique" if r["deduplicate"] else "_all")
            for label, count in groups:
                if count:
                    self.add("category_rows", count, r["total"], i, group=label, code=method)
        if "counts" in self.groups and not found:
            self.warnings.add("noCounts")

    def compare(self, context, data, before, after):
        left = context.catalog.dataset(data["projectId"], data["id"], before)
        right = context.catalog.dataset(data["projectId"], data["id"], after)
        if left["versionId"] == right["versionId"]:
            raise Problem("invalid")
        if left["sourceVersionId"] != right["sourceVersionId"]:
            # Row numbers identify different records across full CSV uploads.
            self.warnings.add("noComparison")
            return
        with context.catalog.connection() as db:
            for a, b in ((left, right), (right, left)):
                if a["versionId"] == b["parentId"]:
                    raw = db.execute(
                        "SELECT info FROM table_versions WHERE dataset=? AND versionId=?",
                        (data["id"], b["versionId"]),
                    ).fetchone()[0]
                    self.operations.update(
                        op["kind"]
                        for op in json.loads(raw)["actions"]
                        if op["kind"] in {"trim_text", "rename_column"}
                        and int(op["columnId"][1:]) in self.selected
                    )
        summary = difference(
            context.catalog.snapshot(left),
            context.catalog.snapshot(right),
            left["columns"],
            right["columns"],
            limit=0,
            fields=sorted(self.selected),
        )
        if self.counts.allow(
            summary["changedRows"],
            summary["changedCells"],
            self.rows,
            *(c["changedCells"] for c in summary["columns"]),
        ):
            self.add("changed_rows", summary["changedRows"], self.rows)
            self.add("changed_cells", summary["changedCells"])
        old, new = context.audit(left), context.audit(right)
        if not old or not new or old["settings"] != new["settings"]:
            self.warnings.add("unmatched")
            return
        self.protected.update(left["sensitiveColumns"], right["sensitiveColumns"])
        if self.whole:
            a = next((m for m in old["matches"] if m["mode"] == "exact"), None)
            b = next((m for m in new["matches"] if m["mode"] == "exact"), None)
            if (
                a
                and b
                and self.counts.allow(
                    a["repeats"],
                    b["repeats"],
                    abs(a["repeats"] - b["repeats"]),
                    a["participants"],
                    b["participants"],
                    a["groups"],
                    b["groups"],
                    self.rows,
                )
            ):
                self.add("before_repeats", a["repeats"], self.rows)
                self.add("after_repeats", b["repeats"], self.rows)
        for c in summary["columns"]:
            i = int(c["columnId"][1:])
            a, b = old["profiles"][i], new["profiles"][i]
            if self.counts.allow(
                a["missing"], b["missing"], abs(a["missing"] - b["missing"]), self.rows
            ):
                self.add("before_missing", a["missing"], self.rows, i)
                self.add("after_missing", b["missing"], self.rows, i)
            if (
                "statistics" in self.groups
                and c["changedCells"]
                and self.counts.allow(c["changedCells"])
            ):
                self.stats(a, i, "before_")
                self.stats(b, i, "after_")
