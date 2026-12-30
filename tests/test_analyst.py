"""Real project API and calculations, with synthetic CSVs and no Codex process."""

import json
import sqlite3
import threading
import time
import unittest
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from server.analyst.history import history
from server.analyst.mix import FIELDS, mix_breakdown
from server.analyst.plan import MAX_PROMPT_BYTES, evidence, prompt, read_decision, render
from server.codex import transport as codex_transport
from tests.local_server import local_server

SALES = (
    b"region,amount,comment,password\n"
    b"N,900,contact@example.invalid,hidden-value\n"
    b"N,100.5,note,hidden-value\n"
    b"S,7, note ,hidden-value\n"
)
REGIONS = b"code,area\nN,North\nS,South\n"
QUESTION = "Покажи топ-3 региона по сумме продаж"
TOTAL = "SELECT c0, sum(num(c1)) revenue FROM t1 GROUP BY c0 ORDER BY revenue DESC LIMIT 3"
JOIN = "SELECT b.c1, count(*) FROM t1 a JOIN t2 b ON a.c0=b.c0 GROUP BY b.c1 ORDER BY 1"
MEMORY = "Считать только оплаченные продажи."


def reply(kind="answer", **values):
    return json.dumps(
        {
            "kind": kind,
            "queries": [],
            "answer": "",
            "method": "",
            "limitations": [],
            "next": [],
            "memory": "",
            **values,
        }
    )


def query(sql):
    return reply(
        "query",
        queries=[
            {
                "title": "Продажи",
                "reason": "Сопоставить регионы",
                "chart": "bar",
                "sql": sql,
            }
        ],
    )


def deep(kind="answer", **values):
    return reply(kind, **{"overview": 0, "hypotheses": [], "recommendations": [], **values})


class CompositionTests(unittest.TestCase):
    def test_only_two_complete_comparable_populations(self):
        source = [
            ["Jan", "A", 72, 80],
            ["Jan", "B", 8, 20],
            ["Mar", "A", 19, 20],
            ["Mar", "B", 40, 80],
        ]
        query = {
            "sql": "SELECT ...",
            "columns": FIELDS,
            "rows": source,
            "error": None,
            "truncated": False,
        }
        self.assertEqual(mix_breakdown(query, 2, "en")["rows"], [[80, 59, 86, 6, -27, -21]])
        for change in [
            {"truncated": True},
            {"error": "failed"},
            {"columns": FIELDS[::-1]},
            {"sql": "SELECT ... LIMIT 4"},
            {"rows": source[:3]},
            {"rows": source + source},
            {"rows": source[::-1]},
            {"rows": source[:2]},
            {"rows": source + [["Sep", "A", 1, 1]]},
            *[
                {"rows": [*source[:3], last]}
                for last in [
                    ["Mar", "B", 3, 0],
                    ["Mar", "B", 9, 8],
                    ["Mar", "B", -1, 8],
                    ["Mar", "B", None, 1],
                    ["Mar", None, 1, 1],
                    ["Mar", "B", 1, "7"],
                ]
            ],
        ]:
            with self.subTest(change=change):
                self.assertIsNone(mix_breakdown({**query, **change}, 2, "ru"))


def payload(text):
    return json.loads(text.rsplit("\nDATA\n", 1)[1])


class HistoryTests(unittest.TestCase):
    def test_recent_context_and_older_agreements_before_recalculation(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.row_factory = sqlite3.Row
        db.execute("CREATE TABLE analyst_messages(id,dialogId,state,memory,body)")
        for i in range(20):
            db.execute(
                "INSERT INTO analyst_messages VALUES(?,?,?,?,?)",
                (
                    i,
                    "sales",
                    "error" if i == 16 else "done",
                    str(i if i != 17 else 10),
                    json.dumps(dict(question=i, answer="", method="", queries=[])),
                ),
            )
        turns, agreements = history(db, "sales", before=18)
        self.assertEqual([turn["question"] for turn in turns], [11, 12, 13, 14, 15, 17])
        self.assertEqual(agreements, [str(i) for i in [4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 10]])


class AnalystTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.prompts, self.responses = [], []

        def fake(control, prompt, schema):
            control.sending()
            self.prompts.append(payload(prompt))
            return self.responses.pop(0)

        self.invoke = self.enterContext(patch.object(codex_transport, "invoke", side_effect=fake))
        self.enterContext(
            patch.object(codex_transport, "check_cli", return_value=(None, "codex-cli 1"))
        )
        self.servers = self.enterContext(ExitStack())
        self.restart()
        refs = self.client.confirm(self.client.upload(SALES, filename="sales.csv"), name="Продажи")
        self.project = "/projects/" + refs["projectId"]
        self.base = self.project + "/analyst"
        self.focus = refs["datasetId"]
        self.table = self.project + "/datasets/" + self.focus

    def restart(self):
        self.servers.close()
        self.client = self.servers.enter_context(local_server(self.root))
        self.post("/assistant", {"enabled": True})

    def post(self, path, body, status=200):
        return self.client.request("POST", path, body, status=status)

    def get(self, path, status=200, **options):
        return self.client.request("GET", path, status=status, **options)

    def regions(self):
        preview = self.client.upload(REGIONS, self.project, filename="regions.csv")
        refs = self.client.confirm(preview, self.project)
        return self.project + "/datasets/" + refs["datasetId"]

    def preview(self, status=200, **values):
        body = {"lang": "ru", "focusId": self.focus, "question": QUESTION, **values}
        return self.post(self.base + "/preview", body, status)

    def ask(self, *responses, expected="done", token=None, **values):
        token = token or self.preview(**values)["token"]
        self.responses.extend(responses)
        run = self.post(self.base + "/ask", {"token": token})
        self.dialog = run["dialogId"]
        self.thread = self.base + "/dialogs/" + self.dialog
        self.action = self.base + "/messages/" + run["id"] + "/action"
        return self.wait(expected)

    def wait(self, expected):
        for _ in range(250):
            message = self.get(self.thread)["messages"][-1]
            if message["state"] != "running":
                self.assertEqual(message["state"], expected, message)
                return message
            time.sleep(0.025)
        self.fail("Analyst job timeout")

    def test_project_metric_revisions_are_part_of_consent_and_the_report(self):
        url = self.project + "/tools/metrics"
        body = {
            "datasetId": self.focus,
            "epoch": 0,
            "name": "Продажи",
            "spec": {"kind": "sum", "columnId": "c1", "groupBy": "c0"},
            "description": "Сумма по региону",
            "revision": 0,
            "share": True,
        }
        original = self.post(url, body)
        old = self.preview()
        self.assertIn("return kind=clarify", old["prompt"])
        rules = payload(old["prompt"])["businessMetrics"]
        self.assertEqual(rules, old["businessMetrics"])
        self.assertEqual((rules[0]["table"], rules[0]["revision"]), ("t1", 1))
        edit = url + "/" + original["id"] + "/edit"
        self.post(edit, dict(body, revision=1, unit="руб."))
        issue = self.post(self.base + "/ask", {"token": old["token"]}, 409)
        self.assertEqual(issue["code"], "preview_stale")
        self.invoke.assert_not_called()
        conflict = "По правилу проекта считаем сумму. Перейти к среднему?"
        stopped = self.ask(
            json.dumps({**json.loads(query(TOTAL)), "formulaConflict": conflict}),
            depth="deep",
            expected="clarify",
        )
        self.assertEqual(stopped["answer"], conflict)
        self.assertEqual(stopped["queries"], [])
        answer = self.ask(
            json.dumps({**json.loads(query(TOTAL)), "formulaConflict": ""}),
            reply(answer="Лидирует [[1:1:1]].", formulaConflict="", memory=MEMORY),
        )
        self.assertEqual(answer["businessMetrics"][0]["revision"], 2)
        self.assertTrue(
            all(p["businessMetrics"] == answer["businessMetrics"] for p in self.prompts)
        )
        same = payload(self.preview(dialogId=self.dialog)["prompt"])
        self.assertEqual(same["agreements"], [MEMORY])
        self.post(edit, dict(body, revision=2, share=False))
        self.restart()
        self.assertEqual(self.get(self.thread)["messages"][0]["businessMetrics"][0]["unit"], "руб.")
        self.assertNotIn("businessMetrics", payload(self.preview()["prompt"]))
        follow = self.preview(dialogId=self.dialog)
        self.assertTrue(follow["projectRulesChanged"])
        self.assertNotIn(MEMORY, follow["prompt"])
        self.assertEqual(payload(follow["prompt"])["previous"], [])

    def test_metric_visibility_is_all_or_nothing(self):
        for i, patch_values in enumerate(
            [
                {"share": False},
                {"description": "contact@example.invalid"},
                {"spec": {"kind": "distinct", "columnId": "c3"}},
                {"spec": {"kind": "share", "columnId": "c0", "match": "password"}},
                {
                    "spec": {
                        "kind": "count",
                        "filters": [{"columnId": "c3", "op": "ne", "value": ""}],
                    }
                },
            ]
        ):
            definition = {
                "datasetId": self.focus,
                "epoch": 0,
                "name": f"Restricted {i}",
                "revision": 0,
                "share": True,
                "spec": {"kind": "count"},
                **patch_values,
            }
            self.post(self.project + "/tools/metrics", definition)
        self.assertNotIn("Restricted", self.preview()["prompt"])
        self.invoke.assert_not_called()

    def test_confirm_once_evidence_and_followup_after_restart(self):
        preview = self.preview()
        self.assertEqual(preview["limit"], 3)
        self.assertEqual(self.get(self.base)["dialogs"], [])
        self.invoke.assert_not_called()
        token = preview["token"]
        self.post(self.base + "/ask", {"token": token, "question": "Другая задача"}, 422)
        first = self.ask(
            query(TOTAL),
            reply(
                answer="Лидирует [[1:1:1]] с суммой [[1:1:2]].",
                memory=MEMORY,
                method="Сумма по регионам.",
                limitations=["Минимум — [[1:2:2]]."],
                next=["Проверить [[1:2:1]]?"],
            ),
            token=token,
        )
        self.assertEqual(first["answer"], "Лидирует N с суммой 1\u00a0000,5.")
        self.assertEqual(first["agreement"], MEMORY)
        self.assertEqual(first["limitations"], ["Минимум — 7."])
        self.assertEqual(first["next"], ["Проверить S?"])
        self.assertEqual(first["queries"][0]["chart"], "bar")
        self.assertEqual(first["queries"][0]["displayColumns"], ["region", "revenue"])
        self.assertEqual(self.prompts[1]["results"][0]["columns"], ["c0", "revenue"])
        self.assertNotIn("displayColumns", self.prompts[1]["results"][0])
        self.assertEqual(first["queries"][0]["sentRows"], 2)
        self.assertFalse(first["unverifiedNumbers"])
        self.assertEqual(self.prompts[0], payload(preview["prompt"]))
        self.assertEqual(self.prompts[1]["results"][0]["rows"], [["N", 1000.5], ["S", 7]])
        self.assertEqual(
            self.post(self.base + "/ask", {"token": token}, 409)["code"], "preview_stale"
        )
        self.assertEqual(self.invoke.call_count, 2)
        self.restart()
        self.assertEqual(self.get(self.thread)["messages"], [first])
        self.assertEqual(self.get(self.base)["dialogs"][0]["id"], self.dialog)
        self.assertEqual(payload(self.preview()["prompt"])["previous"], [])
        self.ask(
            reply("clarify", answer="С каким периодом сравнить?"),
            question="А если сравнить?",
            dialogId=self.dialog,
            expected="clarify",
        )
        self.assertEqual(self.prompts[-1]["agreements"], [MEMORY])
        self.assertEqual(self.prompts[-1]["previous"][0]["answer"], first["answer"])
        self.assertEqual(len(self.get(self.thread)["messages"]), 2)

    def test_conversion_mix_from_csv_to_report(self):
        # A controlled plan tests the calculations and evidence, not the model's choice of method.
        rows = ["period,customer_segment,purchased"]
        for month, segment, visits, orders in (
            ("2026-01", "A", 80, 72),
            ("2026-01", "B", 20, 8),
            ("2026-02", "A", 20, 19),
            ("2026-02", "B", 80, 40),
        ):
            rows.extend(f"{month},{segment},{int(i < orders)}" for i in range(visits))
        uploaded = self.client.upload("\n".join(rows).encode(), self.project, filename="visits.csv")
        focus = self.client.confirm(uploaded, self.project)["datasetId"]
        checks = [
            (
                "Помесячно",
                "SELECT c0, count(*), sum(num(c2)), round(100*avg(num(c2)),2) "
                "FROM t2 GROUP BY c0 ORDER BY c0",
            ),
            (
                "По группам",
                "SELECT c0,c1,count(*), sum(num(c2)), round(100*avg(num(c2)),2) "
                "FROM t2 GROUP BY c0,c1 ORDER BY c0,c1",
            ),
            (
                "В составе января",
                """WITH segments AS (
                SELECT c1, sum(CASE WHEN c0='2026-01' THEN 1 ELSE 0 END) AS jan_visits,
                       avg(CASE WHEN c0='2026-02' THEN num(c2) END) AS feb_rate
                FROM t2 GROUP BY c1
            ) SELECT round(100*sum(jan_visits*feb_rate)/sum(jan_visits),2) FROM segments""",
            ),
        ]
        plan = reply(
            "query",
            queries=[
                dict(title=title, reason="Сравнить доли покупок", chart="table", sql=sql)
                for title, sql in checks
            ],
        )
        result = self.ask(
            plan,
            reply(answer="С [[1:1:4]]% до [[1:2:4]]%. При составе января было бы [[3:1:1]]%."),
            focusId=focus,
            question="Как менялась доля визитов с покупкой?",
        )
        totals, segments, adjusted = [q["rows"] for q in self.prompts[-1]["results"]]
        self.assertEqual(totals, [["2026-01", 100, 80, 80], ["2026-02", 100, 59, 59]])
        self.assertEqual(
            segments,
            [
                ["2026-01", "A", 80, 72, 90],
                ["2026-01", "B", 20, 8, 40],
                ["2026-02", "A", 20, 19, 95],
                ["2026-02", "B", 80, 40, 50],
            ],
        )
        self.assertEqual(adjusted, [[86]])
        self.assertEqual(result["answer"], "С 80% до 59%. При составе января было бы 86%.")

    def test_deep_alternatives_and_local_contribution_survive_restart(self):
        rows = ["period,segment,purchased"]
        for month, category, n, events in [
            ("2026-01", "A", 80, 72),
            ("2026-01", "B", 20, 8),
            ("2026-02", "A", 20, 19),
            ("2026-02", "B", 80, 40),
        ]:
            rows.extend(f"{month},{category},{int(j < events)}" for j in range(n))
        preview = self.client.upload("\n".join(rows).encode(), self.project, filename="visits.csv")
        focus = self.client.confirm(preview, self.project)["datasetId"]
        self.preview(status=422, depth="other")
        review = self.preview(question="Почему снизилась конверсия?", depth="deep", focusId=focus)
        self.assertEqual(review["depth"], "deep")
        self.assertEqual(self.invoke.call_count, 0)
        step1 = deep(
            "query",
            queries=[
                dict(
                    title="Конверсия",
                    reason="Сравнить общие доли",
                    chart="bar",
                    sql="SELECT c0, count(*), round(100*avg(num(c2)),2) AS rate FROM t2 GROUP BY 1 ORDER BY 1",
                )
            ],
        )
        step2 = deep(
            "query",
            queries=[
                dict(
                    title="Состав",
                    reason="Отделить изменение состава",
                    chart="table",
                    sql="""SELECT trim(c0) AS period_key, 'Сегмент: ' || trim(c1) AS segment_key,
                   count(CASE WHEN num(c2)=1 THEN 1 END) AS successes, count(*) AS eligible
                   FROM t2 GROUP BY 1,2 ORDER BY 1,2""",
                )
            ],
        )
        final = deep(
            answer="Конверсия изменилась с [[1:1:3]]% до [[1:2:3]]%.",
            overview=1,
            method="Доля визитов с покупкой.",
            hypotheses=[
                dict(
                    title="Сменился состав",
                    status="supported",
                    explanation="Вклад состава [[3:1:5]] п. п. При прежних весах [[3:1:3]]%.",
                    limitation="Это описательное сравнение.",
                ),
                dict(
                    title="Дело в рекламе",
                    status="insufficient",
                    explanation="Канал неизвестен.",
                    limitation="Нет разметки.",
                ),
            ],
            recommendations=[
                dict(
                    action="Сверить каналы.",
                    basis="Сдвиг [[3:1:5]] п. п.",
                    risk="Сезонность.",
                    metric="Доля визитов по каналам.",
                )
            ],
        )
        result = self.ask(step1, step2, final, token=review["token"])
        self.assertEqual(
            (result["calls"], result["depth"], result["overviewColumn"]), (3, "deep", 3)
        )
        self.assertEqual(self.prompts[1]["results"][0]["rows"][1], ["2026-02", 100, 59])
        local = self.prompts[2]["results"][2]
        self.assertEqual(local["derivedFrom"], 2)
        self.assertEqual(local["rows"], [[80, 59, 86, 6, -27, -21]])
        self.assertEqual(result["hypotheses"][0]["queries"], [3])
        self.assertEqual(result["hypotheses"][1]["queries"], [])
        self.assertIn("-27", result["recommendations"][0]["basis"])
        self.assertFalse(result["unverifiedNumbers"])
        self.assertTrue(
            all(call.args[2]["title"] == "DeepDecision" for call in self.invoke.call_args_list)
        )
        self.restart()
        self.assertEqual(self.get(self.thread)["messages"], [result])
        self.assertEqual(self.invoke.call_count, 3)

    def test_deep_rejects_untraceable_hypotheses_and_actions(self):
        results = [dict(error=None, rows=[[40, 50]])]
        hypothesis = dict(
            title="Спрос вырос",
            status="supported",
            explanation="Заказы выросли до [[1:1:2]].",
            limitation="Неизвестны цены.",
        )
        rec = dict(
            action="Проверить цену.", basis="Заказов [[1:1:2]].", risk="Скидки.", metric="Чек."
        )

        def finish(h, actions):
            decision = read_decision(
                deep(
                    answer="Заказов [[1:1:2]].",
                    method="Сравнили месяцы.",
                    hypotheses=[h],
                    recommendations=actions,
                    overview=1,
                ),
                results,
                "deep",
            )
            return render(decision, results, "ru")

        self.assertTrue(
            finish({**hypothesis, "limitation": "Охват 99%."}, [rec])["unverifiedNumbers"]
        )
        for h, actions in [
            ({**hypothesis, "explanation": "Всё хорошо."}, [rec]),
            ({**hypothesis, "explanation": "[[1:9:1]]"}, [rec]),
            (hypothesis, []),
            (hypothesis, [rec] * 4),
            (hypothesis, [{**rec, "basis": "Мы так решили."}]),
            (hypothesis, [{**rec, "risk": "[[2:1:1]]"}]),
        ]:
            with self.assertRaises(codex_transport.Unavailable):
                finish(h, actions)

    def test_new_research_after_full_refresh_has_no_old_evidence(self):
        first = self.ask(query(TOTAL), reply(answer="Ранее [[1:1:2]].", memory=MEMORY))
        old_thread = self.thread
        token = self.preview(question="Покажи прогноз")["token"]
        upload = self.client.upload(
            b"amount,region,comment,password\n25,S,ok,x\n30,S,ok,y\n",
            self.project,
            filename="updated.csv",
        )
        route = self.table + "/versions/1/refresh"
        request = {"token": upload["id"], "epoch": 0}
        self.assertTrue(self.post(route + "/check", request)["reordered"])
        self.post(route, {**request, "confirm": True})
        self.assertTrue(self.get(old_thread)["dialog"]["stale"])
        self.post(self.base + "/ask", {"token": token}, 409)
        preview = self.preview(recalculateId=first["id"])
        facts = payload(preview["prompt"])
        self.assertEqual((facts["tables"][0]["version"], facts["tables"][0]["rows"]), (2, 2))
        self.assertTrue(facts["recalculate"])
        self.assertEqual(facts["results"], [])
        self.assertNotIn("Ранее", preview["prompt"])
        self.assertNotIn(TOTAL, preview["prompt"])
        self.assertEqual(self.invoke.call_count, 2)
        fresh = self.ask(
            query("SELECT sum(num(c1)) FROM t1"),
            reply(answer="Теперь [[1:1:1]]."),
            token=preview["token"],
        )
        self.assertEqual(fresh["answer"], "Теперь 55.")
        self.assertNotEqual(old_thread, self.thread)
        self.assertEqual(self.get(old_thread)["messages"][0]["answer"], first["answer"])

    def test_poll_only_changed_messages_and_refresh_version_state(self):
        first = self.ask(query(TOTAL), reply(answer="[[1:1:1]]"))
        thread = self.thread
        rev = self.get(thread)["revision"]
        poll = f"{thread}?tail={first['id']}&known={rev}"
        same = self.get(poll)
        self.assertEqual((same["messages"], same["revision"]), ([], rev))
        second = self.ask(
            query("SELECT count(*) FROM t1"),
            reply(answer="[[1:1:1]]"),
            dialogId=self.dialog,
            question="Всего строк?",
        )
        delta = self.get(poll)
        self.assertEqual(delta["messages"], [second])
        self.assertEqual(delta["fromMessage"], first["id"])
        self.assertNotEqual(delta["revision"], rev)
        other = self.ask(query(TOTAL), reply(answer="[[1:1:2]]"))
        reload = self.get(thread + "?tail=" + other["id"])
        self.assertIsNone(reload["fromMessage"])
        self.assertEqual(reload["messages"], [first, second])
        self.regions()
        stale = self.get(f"{thread}?tail={second['id']}&known={delta['revision']}")
        self.assertTrue(stale["dialog"]["stale"])
        self.assertFalse(stale["messages"])

    def test_wide_project_keeps_all_fields_without_reintroducing_omitted_values(self):
        headers = [f"field_{i}" for i in range(160)]
        header = ",".join(headers)
        rows = [",".join([f"Регион поставки товаров номер {i}"] * len(headers)) for i in range(10)]
        raw = "\n".join([header, *rows]).encode()
        for i in range(3):
            preview = self.client.upload(raw, self.project, filename=f"table{i}.csv")
            self.client.confirm(preview, self.project)
        review = self.preview()
        self.assertLess(review["exampleLimit"], 5)
        self.assertLessEqual(len(review["prompt"].encode()), MAX_PROMPT_BYTES)
        self.invoke.assert_not_called()
        self.ask(query(TOTAL), reply(answer="[[1:1:1]]"), token=review["token"])
        self.assertEqual(payload(review["prompt"]), self.prompts[0])
        self.assertEqual(self.prompts[0]["tables"], self.prompts[1]["tables"])
        self.assertEqual(len(self.prompts[0]["tables"]), 4)
        for table in self.prompts[0]["tables"][1:]:
            self.assertEqual([col["name"] for col in table["columns"].values()], headers)
            for col in table["columns"].values():
                self.assertLessEqual(len(col.get("examples", [])), review["exampleLimit"])

    def test_followup_shares_only_the_rows_that_fit_and_marks_the_rest(self):
        rows = [["длинный текст " * 12] for _ in range(100)]
        query = dict(rows=rows, sql=TOTAL, columns=["v"], error=None, truncated=False)
        context = {"question": "вопрос", "tables": [{"name": "x" * 110000}]}
        text, results = prompt(context, dict(calls=1, limit=3, queries=[query], links=[]))
        self.assertLessEqual(len(text.encode()), MAX_PROMPT_BYTES)
        sent = results[0]["rows"]
        self.assertTrue(0 < len(sent) < len(rows))
        self.assertTrue(results[0]["truncated"])
        self.assertEqual(sent, rows[: len(sent)])
        self.assertEqual(len(query["rows"]), 100)

    def test_dictionary_keys_and_unverified_result(self):
        body = {
            "epoch": 0,
            "question": "Что означает одна строка?",
            "mode": "dictionary",
            "requestId": "1234567890abcdef1234567890abcdef",
        }
        self.post(self.table + "/versions/1/questions", body)
        table = payload(self.preview()["prompt"])["tables"][0]
        self.assertEqual(table["verifiedKeys"], [["c1"], ["c2"]])
        self.assertNotIn("c3", table["columns"])
        message = self.ask(query(TOTAL), reply(answer="У [[1:1:1]] продажи 999999."))
        self.assertTrue(message["unverifiedNumbers"])

    def test_evidence_keeps_small_decimals_and_never_cites_overflow(self):
        rows = [[1.3e-11, 1000.0]] + [["строка " * 35] * 2 for _ in range(60)]
        sent = evidence(
            [dict(rows=rows, sql=TOTAL, columns=["a", "b"], error=None, truncated=False)]
        )
        self.assertTrue(sent[0]["truncated"])
        self.assertTrue(1 < len(sent[0]["rows"]) < len(rows))
        decision = read_decision(reply(answer="1. Топ-3\n2. [[1:1:1]] / [[1:1:2]]"), sent)
        rendered = render(decision, sent, "ru")
        self.assertIn("0,000000000013 / 1\u00a0000", rendered["answer"])
        self.assertFalse(rendered["unverifiedNumbers"])

    def test_snapshot_change_requires_a_new_confirmation_and_recalculation(self):
        sql = "SELECT count(DISTINCT c2) FROM t1"
        first = self.ask(query(sql), reply(answer="Разных отметок — [[1:1:1]].", memory=MEMORY))
        later = self.ask(
            query(sql),
            reply(answer="[[1:1:1]]"),
            dialogId=self.dialog,
            question="Сколько разных отметок?",
        )
        original = self.thread
        pending = self.preview()
        path = self.table + "/versions/1/previews"
        change = self.post(path, {"actions": [{"kind": "trim_text", "columnId": "c2"}]})
        self.post(path + "/" + change["id"] + "/apply", {"key": "save-table"})
        self.post(self.base + "/ask", {"token": pending["token"]}, 409)
        self.assertTrue(self.get(self.base)["dialogs"][0]["stale"])
        self.assertEqual(self.preview(409, dialogId=self.dialog)["code"], "version_changed")
        self.preview(422, recalculateId=later["id"], question="Подмена вопроса")
        self.assertEqual(self.invoke.call_count, 4)
        fresh = self.ask(
            query(sql),
            reply(answer="[[1:1:1]]"),
            recalculateId=later["id"],
            question=later["question"],
        )
        self.assertNotEqual(self.thread, original)
        self.assertEqual((later["answer"], fresh["answer"]), ("3", "2"))
        self.assertTrue(self.get(original)["messages"][0]["stale"])
        self.assertFalse(fresh["stale"])
        self.assertEqual(self.prompts[-2]["previous"], [{"question": first["question"]}])
        self.assertEqual(self.prompts[-2]["agreements"], [MEMORY])
        self.assertEqual(self.prompts[-2]["tables"][0]["version"], 2)

    def test_private_fields_and_cross_project_scope(self):
        refs = self.client.confirm(
            self.client.upload(REGIONS, filename="outside.csv"), name="Другой"
        )
        other = "/projects/" + refs["projectId"] + "/analyst"
        self.preview(404, focusId=refs["datasetId"])
        self.preview(422, question="Письма contact@example.invalid")
        self.post(other + "/ask", {"token": self.preview()["token"]}, 409)
        self.invoke.assert_not_called()
        self.ask(
            query("SELECT c2, c3, count(*) FROM t1 GROUP BY c2,c3 ORDER BY c2"),
            reply(answer="Первая группа — [[1:1:3]]."),
        )
        self.assertNotIn("c3", self.prompts[0]["tables"][0]["columns"])
        for text in ("password", "hidden-value", "contact@example.invalid", "outside.csv"):
            self.assertNotIn(text, json.dumps(self.prompts))
        rows = self.prompts[1]["results"][0]["rows"]
        self.assertTrue(all(row[1] is None for row in rows))
        self.assertIn("•••", [row[0] for row in rows])
        self.get(other + "/dialogs/" + self.dialog, 404)
        self.post(self.action.replace(self.base, other), {"action": "stop"}, 404)
        self.post(
            other + "/preview",
            {
                "lang": "ru",
                "focusId": refs["datasetId"],
                "question": QUESTION,
                "dialogId": self.dialog,
            },
            404,
        )

    def test_stop_discards_late_answer_and_disable_cancels_waiting_consent(self):
        reached, release = threading.Event(), threading.Event()

        def late(control, *_):
            control.sending()
            reached.set()
            release.wait(5)
            return query(TOTAL)

        self.invoke.side_effect = late
        job = self.post(self.base + "/ask", {"token": self.preview()["token"]})
        self.thread = self.base + "/dialogs/" + job["dialogId"]
        try:
            self.assertTrue(reached.wait(5))
            self.post(self.base + "/messages/" + job["id"] + "/action", {"action": "stop"})
        finally:
            release.set()
        self.assertEqual(self.wait("stopped")["queries"], [])
        token = self.preview()["token"]
        self.post("/assistant", {"enabled": False})
        self.post(self.base + "/ask", {"token": token}, 409)
        self.post("/assistant", {"enabled": True})
        self.assertEqual(
            self.post(self.base + "/ask", {"token": token}, 409)["code"], "preview_stale"
        )
        self.assertEqual(self.invoke.call_count, 1)

    def test_version_change_during_pause_cannot_send_or_apply_to_new_snapshot(self):
        self.regions()
        self.ask(query(JOIN), expected="join")
        path = self.table + "/versions/1/previews"
        change = self.post(path, {"actions": [{"kind": "trim_text", "columnId": "c2"}]})
        self.post(path + "/" + change["id"] + "/apply", {"key": "save-table"})
        self.assertEqual(self.post(self.action, {"action": "join"}, 409)["code"], "version_changed")
        self.assertTrue(self.wait("stopped")["stale"])
        self.assertEqual(self.invoke.call_count, 1)

    def test_join_stops_before_execution_and_requires_explicit_approval(self):
        self.regions()
        waiting = self.ask(query(JOIN), expected="join")
        previous = self.get(self.thread)
        self.assertEqual(len(self.prompts[0]["tables"]), 2)
        self.assertEqual(waiting["queries"][0]["rows"], [])
        self.assertEqual(waiting["links"][0]["kind"], "many_to_one")
        self.assertEqual(waiting["links"][0]["joinedRows"], 3)
        self.post(self.action, {"action": "stop"})
        self.assertEqual(self.wait("stopped")["queries"][0]["rows"], [])
        stopped = self.get(
            self.thread + "?tail=" + waiting["id"] + "&known=" + previous["revision"]
        )
        self.assertEqual([m["state"] for m in stopped["messages"]], ["stopped"])
        self.post(self.action, {"action": "join"}, 409)
        self.assertEqual(self.invoke.call_count, 1)
        self.ask(query(JOIN), reply(answer="Лидирует [[1:1:1]]."), expected="join")
        self.post(self.action, {"action": "join"})
        result = self.wait("done")
        self.assertEqual(result["queries"][0]["rows"], [["North", 2], ["South", 1]])
        self.assertEqual(result["answer"], "Лидирует North.")
        self.assertEqual(result["calls"], 2)
        self.assertEqual(self.prompts[-1]["relationships"], waiting["links"])
        self.post(self.action, {"action": "join"}, 409)

    def test_three_calls_then_explicit_extension_or_finish_locally(self):
        steps = [query(f"SELECT {agg} FROM t1") for agg in ("count(*)", "min(c0)", "max(c0)")]
        waiting = self.ask(*steps, reply(answer="Последний регион — [[3:1:1]]."), expected="extend")
        self.assertEqual((waiting["calls"], waiting["limit"], self.invoke.call_count), (3, 3, 3))
        self.assertEqual(waiting["queries"][2]["rows"], [["S"]])
        self.post(self.action, {"action": "extend"})
        result = self.wait("done")
        self.assertEqual((result["calls"], result["limit"]), (4, 4))
        self.assertEqual(result["answer"], "Последний регион — S.")
        self.ask(*steps, expected="extend")
        self.post(self.action, {"action": "finish"})
        self.assertEqual(self.wait("done")["calls"], 3)
        self.assertEqual(self.invoke.call_count, 7)

    def test_invalid_decisions_and_recovery_from_invalid_calculation(self):
        for steps, error in (
            (["{invalid"], "invalid_reply"),
            ([reply(answer="Непроверенный ответ")], "unverified"),
            ([query(TOTAL), reply(answer="[[1:99:2]]")], "unverified"),
            ([query(TOTAL), query(TOTAL)], "invalid_reply"),
        ):
            with self.subTest(steps=steps):
                result = self.ask(*steps, expected="error")
                self.assertEqual(result["error"], error)
                self.assertFalse(result["answer"])
        result = self.ask(query("DELETE FROM t1"), query(TOTAL), reply(answer="[[2:1:1]]"))
        self.assertTrue(self.prompts[-1]["results"][0]["error"])
        self.assertEqual(result["answer"], "N")
        self.assertEqual(self.get(self.table + "/original", raw=True), SALES)

    def test_restart_does_not_resume_a_join_and_deletion_clears_affected_dialogs(self):
        second = self.regions()
        self.ask(query(JOIN), expected="join")
        self.restart()
        self.assertEqual(self.wait("stopped")["calls"], 1)
        self.post(self.action, {"action": "join"}, 409)
        self.assertEqual(self.invoke.call_count, 1)
        self.post(
            second + "/delete", {"confirm": True, "updatedAt": self.get(self.project)["updatedAt"]}
        )
        self.get(self.thread, 404)
        self.assertEqual(self.get(self.base)["dialogs"], [])
        self.ask(query(TOTAL), reply(answer="[[1:1:1]]"))
        self.post(
            self.project + "/delete",
            {"confirm": True, "updatedAt": self.get(self.project)["updatedAt"]},
        )
        self.get(self.thread, 404)
        self.get(self.base, 404)
