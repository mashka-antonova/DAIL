"""Verify the project-scoped business dictionary and comparable calculations."""

import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from unittest.mock import patch

from server.tools.calculation import calculate
from tests.local_server import local_server

OLD = b"city,price,refund,status\nA,100,10,paid\nB,50,5,paid\nA,400,40,draft\n"
NEW = b"status;refund;price;city\npaid;10;50;A\npaid;2;90;C\npaid;0;;C\ndraft;9;105;B\n"
RULE = {
    "kind": "sum",
    "columnId": "c1",
    "subtract": ["c2"],
    "groupBy": "c0",
    "filters": [{"columnId": "c3", "op": "eq", "value": "paid"}],
}


class BusinessMetrics(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory(prefix="dail-business-")))
        self.client = self.enterContext(local_server(self.root))
        refs = self.client.confirm(self.client.upload(OLD), name="Продажи")
        self.project = "/projects/" + refs["projectId"]
        self.table = self.project + "/datasets/" + refs["datasetId"]
        self.path = self.project + "/tools/metrics"
        self.values = {
            "datasetId": refs["datasetId"],
            "epoch": 0,
            "name": "Чистая выручка",
            "unit": "₽",
            "description": "С учётом возвратов",
            "share": True,
            "spec": RULE,
            "revision": 0,
        }

    def get(self, path, status=200):
        return self.client.request("GET", path, status=status)

    def post(self, path, body, status=200):
        return self.client.request("POST", path, body, status=status)

    def create(self, **overrides):
        return self.post(self.path, {**self.values, **overrides})

    def entry(self, metric):
        return self.path + "/" + metric["id"]

    def assert_revisions(self, expected):
        with closing(sqlite3.connect(self.root / "projects.sqlite3")) as db:
            found = db.execute("SELECT metric,revision FROM metric_revisions").fetchall()
            self.assertCountEqual(found, expected)
            self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_create_edit_reopen_conflicts_and_delete(self):
        self.assertEqual(self.get(self.path), [])
        first = self.create(name="  Чистая выручка ")
        self.assertEqual(first["name"], self.values["name"])
        self.assertEqual(first["revision"], 1)
        path = self.entry(first)
        self.assertEqual(self.get(path + "/history"), [first])
        duplicate = dict(self.values, name=" ЧИСТАЯ  Выручка")
        self.assertEqual(self.post(self.path, duplicate, 409)["code"], "metric_name")
        other = self.create(name="Количество", spec={"kind": "count"})
        update = dict(self.values, revision=1, share=False, name=other["name"])
        self.assertEqual(self.post(path + "/edit", update, 409)["code"], "metric_name")
        update.update(name="Итого", spec={"kind": "sum", "columnId": "c1"})
        second = self.post(path + "/edit", update)
        self.assertEqual(second["revision"], 2)
        self.assertFalse(second["share"])
        self.assertEqual(self.get(self.path), [second, other])
        self.assertEqual(self.post(path + "/edit", update, 409)["code"], "metric_changed")
        self.post(path + "/calculate", {"revision": 1, "epoch": 0}, 409)
        self.post(path + "/delete", {"revision": 1}, 409)
        with local_server(self.root) as reopened:
            self.assertEqual(reopened.request("GET", path + "/history"), [second, first])
            report = reopened.request("POST", path + "/calculate", {"revision": 2, "epoch": 0})
            self.assertEqual(report["current"]["value"], 550)
        self.post(path + "/delete", {"revision": 2})
        self.get(path + "/history", 404)
        self.assertEqual(self.get(self.path), [other])
        self.assert_revisions([(other["id"], 1)])

    def test_project_and_table_isolation(self):
        first = self.create()
        second = self.client.confirm(self.client.upload(OLD), name="Отдельный проект")
        scope = "/projects/" + second["projectId"] + "/tools/metrics"
        foreign = scope + "/" + first["id"]
        self.assertEqual(self.get(scope), [])
        self.get(foreign + "/history", 404)
        self.post(foreign + "/calculate", {"epoch": 0, "revision": 1}, 409)
        self.post(foreign + "/delete", {"revision": 1}, 409)
        self.post(scope, self.values, 404)
        local = dict(self.values, datasetId=second["datasetId"])
        independent = self.post(scope, local)
        self.post(foreign + "/edit", dict(local, revision=1), 409)
        self.assertNotEqual(first["id"], independent["id"])
        another = self.client.confirm(self.client.upload(OLD, self.project), self.project)
        moved = dict(self.values, datasetId=another["datasetId"], revision=1)
        self.post(self.entry(first) + "/edit", moved, 422)
        self.assertEqual(self.get(self.path), [first])
        self.assertEqual(self.get(scope), [independent])

    def test_delete_table_then_project_removes_only_their_own_history(self):
        first = self.create()
        self.post(self.entry(first) + "/edit", dict(self.values, revision=1, share=False))
        another = self.client.confirm(self.client.upload(OLD, self.project), self.project)
        other = self.create(name="Другая таблица", datasetId=another["datasetId"])
        self.post(
            self.table + "/delete",
            {"updatedAt": self.get(self.project)["updatedAt"], "confirm": True},
        )
        self.assertEqual(self.get(self.path), [other])
        self.assert_revisions([(other["id"], 1)])
        self.post(
            self.project + "/delete",
            {"updatedAt": self.get(self.project)["updatedAt"], "confirm": True},
        )
        self.get(self.path, 404)
        self.assert_revisions([])

    def test_new_full_upload_with_reordered_columns_stale_and_fresh_runs(self):
        metric = self.create()
        path = self.entry(metric) + "/calculate"
        stale = {"revision": 1, "epoch": 0}
        before = self.post(path, stale)
        self.assertEqual(before["current"]["value"], 90 + 45)
        self.assertEqual(before["current"]["rows"], 2)
        draft = self.client.upload(NEW, self.project, filename="updated.csv")
        self.post(
            self.table + "/versions/1/refresh",
            {"token": draft["id"], "epoch": 0, "confirm": True},
        )
        self.assertEqual(self.post(path, stale, 409)["code"], "version_changed")
        self.post(self.entry(metric) + "/edit", dict(self.values, revision=1), 409)
        self.post(self.path, dict(self.values, name="Ещё одна"), 409)
        after = self.post(path, {"epoch": 1, "revision": 1, "previous": 1})
        self.assertEqual(after["previous"], before["current"])
        self.assertEqual(after["current"]["value"], 40 + 88)
        self.assertEqual(after["current"]["missingExamples"], [3])
        self.assertEqual(after["delta"], -7)
        self.assertEqual(after["groups"][0]["label"], "C")
        self.assertEqual(after["groups"][0]["delta"], 88)
        self.assertTrue(after["tests"])

        request = {"epoch": 1, "previous": 1, "datasetId": metric["datasetId"]}
        compare = self.path + "/changes"
        self.post(compare, dict(request, epoch=0), 409)
        self.post(compare, dict(request, previous=2), 422)
        data = self.post(compare, request)
        self.assertFalse(data["sameUpload"])
        self.assertEqual(data["rowsBefore"], 3)
        self.assertEqual(data["missing"], [{"index": 1, "before": 0, "after": 1, "delta": 25}])
        self.assertEqual(data["results"], [{"metric": metric, "result": {**after, "tests": []}}])
        self.assertEqual(self.get(self.entry(metric) + "/history"), [metric])

    def test_revision_changed_in_another_tab_while_calculating(self):
        metric = self.create()
        path = self.entry(metric)
        started, resume = Event(), Event()

        def delayed(*args, **kwargs):
            started.set()
            self.assertTrue(resume.wait(10))
            return calculate(*args, **kwargs)

        with (
            patch("server.tools.metrics.api.calculate", delayed),
            ThreadPoolExecutor(1) as pool,
        ):
            request = {"revision": 1, "epoch": 0}
            response = pool.submit(self.post, path + "/calculate", request, 409)
            try:
                self.assertTrue(started.wait(10))
                changed = dict(self.values, revision=1, spec={"kind": "count"})
                saved = self.post(path + "/edit", changed)
            finally:
                resume.set()
            self.assertEqual(response.result()["code"], "metric_changed")
        self.assertEqual(self.get(path + "/history"), [saved, metric])

    def test_invalid_inputs_never_create_revisions(self):
        for overrides in [
            {"name": "  "},
            {"spec": {"kind": "sum", "columnId": "c19"}},
            {"spec": {"kind": "sum", "columnId": "c1", "subtract": ["c1"]}},
            {"spec": {"kind": "ratio", "columnId": "c1"}},
            {"spec": {"kind": "count", "sql": "SELECT 1"}},
            {"revision": 1},
            {"share": "true"},
        ]:
            with self.subTest(values=overrides):
                self.post(self.path, {**self.values, **overrides}, 422)
        self.assertEqual(self.get(self.path), [])
        self.assert_revisions([])
