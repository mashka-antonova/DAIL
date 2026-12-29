"""Missing-value preparation on synthetic CSVs through the local HTTP API."""

import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from tests.local_server import local_server


def fill(column, value, scope="blank"):
    return {"kind": "fill_missing", "columnId": column, "scope": scope, "value": value}


def normalize(column, scope="audit"):
    return {"kind": "normalize_missing", "columnId": column, "scope": scope}


class MissingValues(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.c = self.enterContext(local_server(self.root))

    def load(self, source):
        data = self.c.confirm(self.c.upload(source.encode()), name="Synthetic")
        return "/projects/{projectId}/datasets/{datasetId}/versions".format(**data)

    def audit(self, path, **changes):
        base = path + "/1/audits"
        settings = self.c.request("GET", base)["settings"]
        settings["overrides"]["1"] = {**settings["global"], **changes}
        key = self.c.request("POST", base, {"settings": settings}, status=202)["id"]
        for _ in range(160):
            result = self.c.request("GET", base + "/" + key)
            if result["state"] not in ("queued", "running"):
                self.assertEqual(result["state"], "done")
                return result
            time.sleep(0.05)
        self.fail("Synthetic audit timed out")

    def preview(self, path, *actions, run=None, status=200):
        return self.c.request(
            "POST",
            path + "/1/previews",
            {
                "actions": list(actions),
                "sourceRunId": run,
                "epoch": 0,
            },
            status=status,
        )

    def save(self, path, preview):
        return self.c.request(
            "POST", path + "/1/previews/" + preview["id"] + "/apply", {"key": "save-once"}
        )

    def test_selected_audit_not_latest_and_stable_rows(self):
        source = "id,income\n01,0\n02,\n02,\n03, \n04, NA\n05,NULL\n06,-1\n07,12500\n08,98000\n"
        path = self.load(source)
        first = self.audit(path, include=["empty", "space", "token", "service"])
        self.assertEqual(first["profiles"][1]["missing"], 6)
        zeros = self.audit(path, include=["service"], services=["0"])
        self.assertEqual(zeros["profiles"][1]["missing"], 1)
        p0 = self.preview(path, fill("c1", "unknown", "audit"), run=zeros["id"])
        self.assertEqual([x["record"] for x in p0["changes"]], [1])
        p = self.preview(path, normalize("c1"), run=first["id"])
        impact = p["columns"][0]
        self.assertEqual((impact["selectedMissing"], impact["replacedMissing"]), (6, 4))
        self.assertEqual([x["record"] for x in p["changes"]], [4, 5, 6, 7])
        self.assertEqual((p["changedRows"], p["newEmpty"], p["mergedValues"]), (4, 4, 4))
        created = self.save(path, p)
        self.assertEqual(created["sourceRunId"], first["id"])
        self.assertEqual(self.save(path, p), created)
        with local_server(self.root) as reopened:
            rows = reopened.request("GET", path + "/2/rows")["rows"]
            self.assertEqual([r[1] for r in rows], ["0", "", "", "", "", "", "", "12500", "98000"])
            self.assertEqual(rows[1], rows[2])
            self.assertEqual(
                reopened.request("GET", path + "/1/compare/2")["changes"], p["changes"]
            )
            self.assertEqual(
                reopened.request("GET", path + "/2/compare/1")["changes"][-1]["after"], "-1"
            )
            self.assertEqual(
                reopened.request("GET", path)["versions"][0]["actions"], [normalize("c1")]
            )
            self.assertEqual(
                reopened.request("GET", path[:-9] + "/original", raw=True), source.encode()
            )

    def test_combined_plan_classifies_raw_cells_before_trim(self):
        path = self.load("a,b,c\n, X ,\n ,\t,\u00a0\nNA,0,NA\n-1,001,-1\n0, 0 ,0\n")
        actions = [
            fill("c0", "Пропуск"),
            fill("c1", "0", "empty"),
            normalize("c2", "blank"),
            {"kind": "trim_text", "columnId": "c1"},
            {"kind": "rename_column", "columnId": "c0", "newName": "Группа"},
        ]
        p = self.preview(path, *actions)
        self.assertEqual(p["changes"], self.preview(path, *reversed(actions))["changes"])
        self.assertEqual((p["changedCells"], p["changedRows"], p["newEmpty"]), (6, 3, 2))
        self.assertEqual(p["columns"][1]["selectedMissing"], 0)
        self.save(path, p)
        v = self.c.request("GET", path + "/2/rows")
        self.assertEqual(v["schema"][0]["name"], "Группа")
        self.assertEqual(
            v["rows"],
            [
                ["Пропуск", "X", ""],
                ["Пропуск", "", ""],
                ["NA", "0", "NA"],
                ["-1", "001", "-1"],
                ["0", "0", "0"],
            ],
        )
        self.assertIn("Пропуск,X,", self.c.request("GET", path + "/2/export", raw=True).decode())
        events = self.c.request("GET", path.split("/datasets/")[0] + "/events")
        self.assertNotIn("Пропуск", str(events))

    def test_audit_case_sensitivity_and_batch_boundary(self):
        path = self.load("id,text\n" + "1,na\n" * 8191 + "2, NA \n3,NA\n4,na\n")
        run = self.audit(path, include=["token"], tokens=["NA"], caseSensitive=True)
        p = self.preview(path, fill("c1", "ready", "audit"), run=run["id"])
        self.assertEqual([x["record"] for x in p["changes"]], [8192, 8193])
        self.assertEqual([x["after"] for x in p["changes"]], ["ready", "ready"])

    def test_explicit_scope_valid_run_and_replacement_required(self):
        path = self.load("id,value\n1,\n2,0")
        other = self.load("id,value\n1,0\n2,")
        run = self.audit(path)
        self.preview(other, normalize("c1"), run=run["id"], status=404)
        for actions in (
            [normalize("c1")],
            [fill("c1", "", "blank")],
            [fill("c1", "\u00a0")],
            [fill("c1", "bad\x00value")],
            [fill("c1", "a" * 121)],
            [fill("c1", "x", "all")],
            [normalize("c1", "blank"), fill("c1", "0")],
            [normalize("c1", "empty")],
        ):
            self.preview(path, *actions, status=422)
        self.assertEqual(self.preview(path, normalize("c1"), run=run["id"])["changedCells"], 0)
        self.assertEqual(len(self.c.request("GET", path)["versions"]), 1)
