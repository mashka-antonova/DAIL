"""Re-check a source audit against a child snapshot, never against a mutable draft."""

import json

from server.quality.engine import ALGORITHM, MODES, check_revision


def source_run(db, data):
    """The selected audit is pinned even when a later parent audit exists."""
    if data["parentId"] is None or data.get("operation") == "refresh":
        return None
    source = data["sourceRunId"]
    row = db.execute(
        """SELECT r.id,r.versionId,r.time,r.algorithm,p.settings
           FROM quality_runs r JOIN quality_plans p USING(dataset,revision,versionId)
           WHERE r.dataset=? AND r.versionId=? AND r.state='done' AND (? IS NULL OR r.id=?)
           ORDER BY r.time DESC LIMIT 1""",
        (data["id"], data["parentId"], source, source),
    ).fetchone()
    return {**row, "settings": json.loads(row["settings"])} if row else None


def _coverage(finding, result, rows):
    """Return records actually checked, including checks with zero failures."""
    code = finding["code"]
    if code == "rule":
        for check in result["rules"]:
            if check["id"] == finding["ruleId"] and check["enabled"]:
                return check["checked"]
        return None
    if code in MODES:
        return next((rows - m["excluded"] for m in result["matches"] if m["mode"] == code), None)
    if code == "missingKey":
        return rows if any(m["mode"] in ("key", "conflict") for m in result["matches"]) else None
    if code == "emptyRows":
        return rows
    return result["profiles"][finding["columns"][0]]["coverage"].get(code)


def compare(db, data, source, result):
    """Freeze the comparison when the child audit completes, before human review."""
    row = db.execute(
        """SELECT json_extract(result,'$.findings') FROM quality_runs
           WHERE id=? AND dataset=? AND versionId=? AND state='done'""",
        (source["id"], data["id"], source["versionId"]),
    ).fetchone()
    before = json.loads(row[0])
    after = {f["id"] for f in result["findings"]}
    cleared, unverified = [], []
    repeated = 0
    for f in before:
        checked = _coverage(f, result, data["rows"])
        if source["algorithm"] != ALGORITHM or f.get("checkRevision", 1) != check_revision(
            f, source["settings"]
        ):
            unverified.append({**f, "why": "methodChanged"})
        elif f["id"] in after:
            repeated += 1
        elif checked is None:
            unverified.append({**f, "why": "notChecked"})
        elif checked < f["total"]:
            # For example, an ignored missing price may remove a violation
            # simply because fewer values were checked.
            unverified.append({**f, "why": "lessData", "checked": checked})
        else:
            cleared.append(f)
    return {
        "id": source["id"],
        "versionId": source["versionId"],
        "time": source["time"],
        "cleared": cleared,
        "unverified": unverified,
        "persistent": repeated,
        "introduced": len(after) - repeated,
    }
