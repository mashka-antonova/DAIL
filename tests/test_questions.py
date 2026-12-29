"""HTTP tests for local questions, history and version boundaries on generated CSV."""

import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from server.analysis import engine as query_engine
from server.codex import transport as codex_transport
from tests.local_server import local_server

CSV = (
    "Дата;Регион;Выручка;Товар\n"
    "01.01.2026;Восток;100;A\n"
    "2026-02-02;Запад;20,5;A\n"
    "2026-02-11;Восток;35;B\n"
    "28.02.2026; Восток ;10;C\n"
    "03.03.2026;Запад;90;D\n"
).encode()
QUESTION = "Сумма выручки по регионам"


class QuestionsTest(unittest.TestCase):
    def setUp(self):
        guard = self.enterContext(
            patch.object(
                codex_transport, "invoke", side_effect=AssertionError("No AI in local mode")
            )
        )
        self.addCleanup(guard.assert_not_called)
        self.root = Path(self.enterContext(TemporaryDirectory(prefix="dail-questions-")))
        self.c = self.enterContext(local_server(self.root))
        self.base = self.import_table()
        self.v1 = self.base + "/1/questions"

    def import_table(self):
        ids = self.c.confirm(self.c.upload(CSV), name="Сводка")
        return "/projects/{projectId}/datasets/{datasetId}/versions".format(**ids)

    def get(self, path, status=200):
        return self.c.request("GET", path, status=status)

    def post(self, path, body, status=200):
        return self.c.request("POST", path, body, status=status)

    def ask(self, question=QUESTION, *, path=None, status=200, **opts):
        body = {"epoch": 0, "question": question, "requestId": uuid4().hex, **opts}
        return self.post(path or self.v1, body, status=status)

    def publish_trimmed(self):
        p = self.post(
            self.base + "/1/previews",
            {"epoch": 0, "actions": [{"kind": "trim_text", "columnId": "c1"}]},
        )
        return self.post(self.base + "/1/previews/" + p["id"] + "/apply", {"key": "qa-confirm"})

    def test_follow_up_uses_previous_measure_and_reopens_without_calculation(self):
        first = self.ask()
        self.assertEqual(first["result"]["value"], 255.5)
        self.assertEqual(
            [(g["label"], g["value"]) for g in first["result"]["groups"]],
            [("Восток", 135), ("Запад", 110.5), (" Восток ", 10)],
        )
        second = self.ask("А по месяцам?", previousId=first["id"])
        self.assertEqual(second["spec"]["period"], "month")
        self.assertEqual(
            [(g["label"], g["value"]) for g in second["result"]["groups"]],
            [("2026-01", 100), ("2026-02", 65.5), ("2026-03", 90)],
        )
        rows = self.get(self.v1 + "/" + second["id"] + "/records?bucket=1")
        self.assertEqual([r["id"] for r in rows["rows"]], [2, 3, 4])
        self.assertEqual(rows["rows"][0]["cells"][2], "20,5")
        self.assertEqual(self.ask("А средняя?", previousId=first["id"])["result"]["value"], 51.1)
        history = self.get(self.v1)
        self.assertEqual([h["previousId"] for h in history], [first["id"], first["id"], None])
        self.assertTrue(all(h["ready"] and "result" not in h for h in history))
        with (
            local_server(self.root) as reopened,
            patch.object(query_engine, "execute") as calculate,
        ):
            self.assertEqual(reopened.request("GET", self.v1), history)
            self.assertEqual(reopened.request("GET", self.v1 + "/" + first["id"]), first)
            calculate.assert_not_called()

    def test_supported_row_question_and_different_products(self):
        filtered = self.ask("Покажи строки, где Выручка > 50")
        self.assertEqual((filtered["spec"]["metric"], filtered["result"]["matched"]), ("rows", 2))
        path = self.v1 + "/" + filtered["id"] + "/records"
        self.assertEqual([r["id"] for r in self.get(path)["rows"]], [1, 5])
        self.assertEqual(self.get(path + "?page=2"), {"total": 2, "rows": []})
        for query in ["?page=0", "?bucket=0", "?bucket=-1"]:
            self.get(path + query, 422)
        products = self.ask("Сколько разных товаров по регионам?")
        self.assertEqual(products["result"]["value"], 4)
        self.assertEqual([r["value"] for r in products["result"]["groups"]], [2, 2, 1])

    def test_ambiguous_goal_review_and_immutable_answer(self):
        item = self.ask("Почему упали продажи?")
        self.assertIsNone(item["result"])
        self.assertTrue(item["reason"])
        path = self.v1 + "/" + item["id"]
        self.get(path + "/records", 422)
        self.ask("А по месяцам?", previousId=item["id"], status=422)
        draft = self.ask(mode="review")
        self.assertIsNone(draft["result"])
        self.assertEqual(draft["spec"]["metric"], "sum")
        self.assertFalse(any(h["ready"] for h in self.get(self.v1)))
        params = {"epoch": 0, "requestId": uuid4().hex, "spec": {"metric": "max", "measure": "c2"}}
        final = self.post(path + "/run", params)
        self.assertEqual(final["result"]["value"], 100)
        self.assertIsNone(final["reason"])
        self.assertEqual(self.post(path + "/run", params, 409)["code"], "analysis_done")
        self.assertEqual(self.get(path), final)
        manual = self.ask("", mode="manual", spec={"metric": "min", "measure": "c2"})
        self.assertEqual(manual["result"]["value"], 10)

    def test_separate_project_cannot_reuse_answer_or_access_records(self):
        first = self.ask()
        other = self.import_table() + "/1/questions"
        self.assertEqual(self.get(other), [])
        path = other + "/" + first["id"]
        self.get(path, 404)
        self.get(path + "/records", 404)
        self.post(path + "/run", {"epoch": 0, "requestId": uuid4().hex, "spec": {}}, 404)
        self.ask("А средняя?", path=other, previousId=first["id"], status=404)
        self.assertEqual(self.get(other), [])
        self.assertEqual(self.get(self.v1 + "/" + first["id"]), first)

    def test_cleaned_values_with_previous_evidence_and_stale_tabs(self):
        original = self.ask()
        self.assertEqual(self.publish_trimmed()["versionId"], 2)
        v2 = self.base + "/2/questions"
        self.assertEqual(self.get(v2), [])
        self.assertEqual(self.ask(status=409)["code"], "version_changed")
        self.ask(previousId=original["id"], path=v2, epoch=1, status=404)
        cleaned = self.ask(path=v2, epoch=1)
        self.assertEqual(
            [(g["label"], g["value"]) for g in cleaned["result"]["groups"]],
            [("Восток", 145), ("Запад", 110.5)],
        )
        evidence = self.get(v2 + "/" + cleaned["id"] + "/records?bucket=0")
        self.assertEqual([r["id"] for r in evidence["rows"]], [1, 3, 4])
        self.assertEqual(evidence["rows"][-1]["cells"][1], "Восток")
        old = self.get(self.v1 + "/" + original["id"] + "/records?bucket=2")
        self.assertEqual(old["rows"][0]["cells"][1], " Восток ")
        self.post(self.base + "/1/activate", {"epoch": 1})
        self.assertEqual(self.ask(status=409)["code"], "version_changed")
        self.assertEqual(self.ask(epoch=2)["result"], original["result"])

    @contextmanager
    def paused_question(self):
        started, release = threading.Event(), threading.Event()
        request_id = uuid4().hex
        original = query_engine.execute

        def delayed(*args, **kwargs):
            result = original(*args, **kwargs)
            started.set()
            if not release.wait(10):
                raise TimeoutError
            return result

        with (
            ThreadPoolExecutor(1) as pool,
            patch.object(query_engine, "execute", side_effect=delayed),
        ):
            pending = pool.submit(self.ask, requestId=request_id, status=409)
            try:
                self.assertTrue(started.wait(10))
                yield request_id, pending, release
            finally:
                release.set()

    def test_cancellation_is_scoped_and_never_saves_a_late_result(self):
        other = self.import_table() + "/1/questions"
        with self.paused_question() as (key, pending, release):
            self.assertEqual(self.ask(status=409)["code"], "analysis_busy")
            stop = "/" + key + "/stop"
            self.assertFalse(self.post(other + stop, {})["stopped"])
            self.assertFalse(self.post(self.v1 + "/" + uuid4().hex + "/stop", {})["stopped"])
            self.assertTrue(self.post(self.v1 + stop, {})["stopped"])
            release.set()
            self.assertEqual(pending.result()["code"], "analysis_cancelled")
        self.assertEqual(self.get(self.v1), [])
        self.assertEqual(self.ask("Сколько строк?")["result"]["value"], 5)

    def test_version_change_during_calculation_discards_answer(self):
        with self.paused_question() as (_, pending, release):
            self.publish_trimmed()
            release.set()
            self.assertEqual(pending.result()["code"], "version_changed")
        self.assertEqual(self.get(self.v1), [])
        self.assertEqual(self.get(self.base + "/2/questions"), [])

    def test_reject_invalid_or_unscoped_requests(self):
        for opts in [
            {"question": ""},
            {"requestId": "invalid"},
            {"mode": "auto", "spec": {}},
            {"mode": "manual"},
            {"mode": "manual", "spec": {"metric": "sum", "measure": "c5"}},
            {"mode": "manual", "spec": {"sql": "select 1"}},
            {
                "mode": "manual",
                "spec": {"filters": [{"column": "c1", "op": "before", "value": "tomorrow"}]},
            },
        ]:
            with self.subTest(opts=opts):
                self.ask(status=422, **opts)
        self.assertEqual(self.get(self.v1), [])
