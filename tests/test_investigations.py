"""Local studies use synthetic CSVs, isolated catalogs and no model access."""

import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from server.core.errors import Problem
from server.quality import store as audit_store
from server.studies import results as study_results
from server.studies.service import Studies
from tests.local_server import local_server
from tests.test_server import SAMPLE

SCHEMA = {"kind": "schema"}
AUDIT = {"kind": "audit"}
CHECK = {"kind": "preview", "columnId": "c4"}
COUNT = {"kind": "counts", "columnId": "c4", "trim": True}
ALT = {**COUNT, "deduplicate": True}
QUESTION = "Где чаще погашают купоны — на кассе или онлайн?"


class Investigations(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory(prefix="dail-studies-")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.c = self.enterContext(local_server(self.root))
        self.base = self.upload()
        self.studies = self.base + "/investigations"

    def upload(self, source=SAMPLE):
        refs = self.c.confirm(self.c.upload(source), name="Исследование", oneColumn=True)
        return "/projects/{projectId}/datasets/{datasetId}/versions/1".format(**refs)

    def get(self, url, status=200):
        return self.c.request("GET", url, status=status)

    def post(self, url, body=None, status=200):
        return self.c.request("POST", url, body or {}, status=status)

    def create(self, question=QUESTION, mode="quick", base=None, **extra):
        path = (base or self.base) + "/investigations"
        task = self.post(path, {"question": question, "mode": mode, **extra})
        return path + "/" + task["id"], task

    def wait(self, url):
        for _ in range(500):
            task = self.get(url)
            if task["status"] != "running":
                return task
            time.sleep(0.025)
        self.fail("Calculation timeout")

    def answer(self, url):
        self.post(url + "/answer")
        task = self.wait(url)
        self.assertEqual(task["status"], "done", task["error"])
        return task

    def test_quick_answer_categories_source_rows_shared_results_and_reopen(self):
        url, initial = self.create()
        self.assertEqual(initial["history"], [])
        self.assertEqual([s["kind"] for s in initial["steps"]], ["schema", "counts"])
        task = self.answer(url)
        run = task["steps"][1]["run"]
        result = run["result"]
        self.assertEqual([c["count"] for c in result["categories"]], [4, 3])
        self.assertEqual([result["missing"], result["total"], result["repeats"]], [1, 8, 1])
        self.assertIn("ничья", result["limitation"]["ru"])
        self.assertEqual(self.get(self.base + "/audits")["runs"], [])
        doc = url + "/runs/" + run["id"]
        page = self.get(doc + "/rows?bucket=1")
        self.assertEqual([r["id"] for r in page["rows"]], [1, 5, 6, 8])
        self.assertEqual(page["rows"][1]["values"][4], " Касса ")
        self.assertEqual(self.get(doc + "/rows?bucket=missing")["rows"][0]["id"], 4)
        self.assertIn("«Касса» — 4", self.get(doc + "/protocol")["text"])
        self.assertIn("Denominator · 8", self.get(doc + "/protocol?lang=en")["text"])
        self.assertEqual(self.post(url + "/mode", {"mode": "research"})["history"], task["history"])
        self.post(url + "/answer", status=422)
        self.post(url + "/mode", {"mode": "quick"})
        self.assertEqual(self.answer(url)["history"], task["history"])
        with local_server(self.root) as reopened:
            self.assertEqual(reopened.request("GET", url)["history"], task["history"])

    def test_manual_dependencies_reorder_revise_and_keep_alternative_separate(self):
        url, task = self.create(mode="research", plan=[SCHEMA, AUDIT, CHECK, COUNT, ALT])
        schema, audit, preview, baseline, alt = task["steps"]

        def step(s):
            return url + "/steps/" + s["id"] + "/runs"

        self.post(step(audit), status=409)
        self.post(step(schema))
        start = self.wait(url)
        self.assertEqual(len(start["history"]), 1)
        self.post(step(alt), status=409)
        self.post(step(preview))
        summary = self.wait(url)["steps"][2]["run"]["result"]
        self.assertEqual((summary["changedCells"], summary["mergedValues"]), (1, 1))
        self.assertEqual(self.get(self.base + "/rows")["rows"][4][4], " Касса ")
        self.post(step(baseline))
        self.wait(url)
        self.post(step(alt))
        current = self.wait(url)
        run = current["steps"][4]["run"]
        self.assertEqual([x["count"] for x in run["result"]["categories"]], [4, 2])
        self.assertEqual(run["result"]["total"], 7)
        self.assertEqual(current["steps"][3]["run"]["result"]["total"], 8)
        path = url + "/runs/" + run["id"]
        self.assertEqual([r["id"] for r in self.get(path + "/rows?bucket=2")["rows"]], [2, 7])
        old = self.get(path + "/protocol")
        updated = self.post(
            url + "/plan", {"revision": 1, "plan": [SCHEMA, CHECK, AUDIT, COUNT, ALT]}
        )
        self.assertEqual(updated["revision"], 2)
        self.assertEqual(updated["history"], current["history"])
        self.post(url + "/plan", {"revision": 1, "plan": [SCHEMA]}, status=409)
        self.post(step(audit), {"revision": 1}, status=409)
        changed = self.post(
            url + "/plan",
            {
                "revision": 2,
                "question": "Сохранить пробелы",
                "plan": [
                    SCHEMA,
                    CHECK,
                    {**COUNT, "id": baseline["id"], "trim": False},
                    {**ALT, "id": alt["id"], "trim": False},
                ],
            },
        )
        self.assertEqual(
            [s["status"] for s in changed["steps"]], ["done", "done", "stale", "stale"]
        )
        self.assertEqual(self.get(path + "/protocol"), old)
        self.post(url + "/mode", {"mode": "quick"})
        new = self.answer(url)
        self.assertEqual(
            [c["count"] for c in new["steps"][2]["run"]["result"]["categories"]], [3, 3, 1]
        )
        self.assertEqual(len(new["history"]), 6)

    def test_audit_cache_rules_coverage_and_no_hidden_repeats(self):
        url, _ = self.create("Как проверить качество данных?")
        old = self.answer(url)["steps"][1]["run"]["result"]
        self.assertEqual(
            [old[k] for k in ("complete", "missing", "groups", "participants", "repeats")],
            [7, 1, 1, 2, 1],
        )
        self.assertFalse(old["reused"])
        self.assertEqual(old["missingByColumn"], [0, 0, 0, 0, 1])
        another, _ = self.create("Какие пропуски?")
        shared = self.answer(another)["steps"][1]["run"]["result"]
        self.assertTrue(shared["reused"])
        self.assertEqual(shared["auditId"], old["auditId"])
        api = self.base + "/audits"
        saved = self.post(api + "/plan", {"settings": {"steps": ["profile"], "style": "camelCase"}})
        self.assertEqual(self.get(url)["status"], "stale")
        updated = self.answer(url)["steps"][1]["run"]["result"]
        self.assertIsNone(updated["repeats"])
        self.assertNotEqual(updated["auditId"], old["auditId"])
        dupes, _ = self.create("Есть ли дубликаты?")
        verified = self.answer(dupes)["steps"][1]["run"]["result"]
        self.assertTrue(verified["supplementalExact"])
        self.assertEqual(verified["repeats"], 1)
        current = self.get(api)
        self.assertEqual(current["settings"], saved["settings"])
        self.assertEqual(len(current["runs"]), 2)
        self.assertEqual(self.get(url)["history"][0]["result"]["auditId"], updated["auditId"])
        self.post(api + "/plan", {"settings": {"thresholds": {"missing": 30.0}}})
        revived = self.answer(url)["steps"][1]["run"]["result"]
        self.assertEqual(revived["auditId"], old["auditId"])
        self.assertTrue(revived["reused"])

    def test_numeric_questions_and_evidence_without_full_audit(self):
        fixed = self.upload(SAMPLE.replace(b"219,13,0009,8,", "219,13,0009,8,Онлайн".encode()))
        path, _ = self.create(QUESTION, base=fixed)
        solved = self.answer(path)["steps"][1]["run"]["result"]
        self.assertEqual([x["count"] for x in solved["categories"]], [4, 4])
        self.assertIn("Первое место", solved["summary"]["ru"])
        self.assertEqual(solved["missing"], 0)
        path, task = self.create("Проверь частоты channel без дубликатов", base=fixed)
        self.assertEqual([s["kind"] for s in task["steps"]], ["schema", "counts", "counts"])
        self.assertEqual(self.answer(path)["steps"][2]["run"]["result"]["total"], 7)
        self.assertEqual(self.get(fixed + "/audits")["runs"], [])

    def test_clarify_limit_tools_and_check_foreign_identifiers(self):
        for q, expected in [
            ("Какая кампания самая успешная?", "metric"),
            ("Сравни группы по количеству записей", "column"),
            ("Calculate average revenue", "unsupported"),
        ]:
            url, task = self.create(q)
            self.assertEqual(task["clarification"], expected)
            self.assertEqual(self.post(url + "/answer")["history"], [])
            self.post(url + "/plan", {"revision": 1, "plan": [SCHEMA, COUNT]})
            task = self.answer(url)
        other, _ = self.create()
        self.get(other + "/runs/" + task["history"][0]["id"] + "/protocol", status=404)
        for plan in [
            [SCHEMA, SCHEMA],
            [SCHEMA, ALT],
            [SCHEMA, ALT, COUNT],
            [SCHEMA, CHECK, CHECK],
            [SCHEMA, {"kind": "apply"}],
            [SCHEMA, {**COUNT, "columnId": "c5"}],
            [SCHEMA, {**COUNT, "columnId": "c0);drop table src"}],
            [SCHEMA, {**COUNT, "sql": "select 1"}],
            [{**SCHEMA, "id": task["steps"][0]["id"]}],
        ]:
            self.post(other + "/plan", {"revision": 1, "plan": plan}, status=422)
        data = {"columns": ["col"] * 5}
        with self.assertRaises(Problem):
            Studies.validate(data, [{"kind": "delete"}])
        self.assertEqual(
            [s["kind"] for s in Studies.validate(data, [ALT])], ["schema", "counts", "counts"]
        )

    def test_version_binding_old_protocol_and_epoch(self):
        url, task = self.create()
        record = self.answer(url)["history"][0]
        self.get(self.upload() + "/investigations/" + task["id"], status=404)
        preview = self.post(
            self.base + "/previews", {"actions": [{"kind": "trim_text", "columnId": "c4"}]}
        )
        self.post(self.base + "/previews/" + preview["id"] + "/apply", {"key": "test"})
        second = self.base[:-1] + "2/investigations"
        self.assertEqual(self.get(second), [])
        self.assertEqual(self.get(second + "?all_versions=true")[0]["status"], "stale")
        self.get(second + "/" + task["id"], status=404)
        self.post(url + "/answer", status=409)
        self.post(url + "/mode", {"mode": "research"}, status=409)
        self.assertFalse(self.get(url)["active"])
        self.assertIn("V1", self.get(url + "/runs/" + record["id"] + "/protocol")["text"])
        self.post(self.base + "/activate", {"epoch": 1})
        self.post(url + "/plan", {"revision": 1, "epoch": 0, "plan": [SCHEMA]}, status=409)
        self.assertEqual(self.answer(url)["history"][0], record)

    def test_cancel_study_does_not_cancel_an_independent_audit(self):
        entered = threading.Event()
        release = threading.Event()
        original = audit_store.calculate

        def delayed(*args):
            entered.set()
            release.wait(5)
            return original(*args)

        with patch("server.quality.store.calculate", side_effect=delayed):
            try:
                result = self.post(self.base + "/audits", {"settings": {}}, status=202)
                self.assertTrue(entered.wait(5))
                url, _ = self.create("Проверь качество")
                self.post(url + "/answer")
                for _ in range(100):
                    if self.get(url)["steps"][1]["status"] == "running":
                        break
                    time.sleep(0.025)
                self.post(url + "/stop")
                self.assertEqual(self.wait(url)["status"], "cancelled")
            finally:
                release.set()
        output = self.answer(url)["steps"][1]["run"]["result"]
        self.assertEqual(output["auditId"], result["id"])
        self.assertTrue(output["reused"])

    def test_double_click_and_cancel_discard_late_results(self):
        url, _ = self.create()
        started = threading.Event()
        resume = threading.Event()
        original = study_results.counts

        def delayed(*args):
            started.set()
            resume.wait(5)
            return original(*args)

        with patch("server.studies.results.counts", side_effect=delayed):
            try:
                with ThreadPoolExecutor(2) as pool:
                    futures = [pool.submit(self.post, url + "/answer") for _ in range(2)]
                    for f in futures:
                        f.result()
                self.assertTrue(started.wait(5))
                self.post(url + "/stop")
            finally:
                resume.set()
        self.assertEqual(self.wait(url)["status"], "cancelled")
        self.assertEqual(len(self.get(url)["history"]), 1)
        self.assertEqual(len(self.answer(url)["history"]), 2)

    def test_keep_first_record_before_trim_and_handle_other_and_empty(self):
        source = b"key,label\n1,x\n1, x \n1,x\n2,\n"
        source += b"".join(f"{i},v{i}\n".encode() for i in range(3, 19))
        base = self.upload(source)
        url, _ = self.create(
            "counts",
            base=base,
            plan=[SCHEMA, {**COUNT, "columnId": "c1"}, {**ALT, "columnId": "c1"}],
        )
        run = self.answer(url)["steps"][-1]["run"]
        self.assertEqual(run["result"]["excluded"], 1)
        self.assertEqual(run["result"]["other"], 7)
        self.assertEqual(run["result"]["missing"], 1)
        path = url + "/runs/" + run["id"] + "/rows"
        self.assertEqual([r["id"] for r in self.get(path + "?bucket=1")["rows"]], [1, 2])
        self.assertEqual(len(self.get(path + "?bucket=other&limit=2&offset=1")["rows"]), 2)
        empty = self.upload(b"id,value\n")
        blank, _ = self.create("Frequency", base=empty, columnId="c1")
        result = self.answer(blank)["steps"][-1]["run"]["result"]
        self.assertEqual([result["categories"], result["missing"], result["total"]], [[], 0, 0])
