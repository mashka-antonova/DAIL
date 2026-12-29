"""Synthetic, local-only checks of the consent boundary. No Codex or network service."""

import json
import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

from server.assistant.projection import Counts
from tests.local_server import local_server
from tests.test_server import SAMPLE

QUESTION = "Как проверить качество данных?"
CARD = {
    "label": "Моя локальная подпись",
    "semantic": "monetary_amount",
    "description": "Сумма покупки",
    "unit": "USD",
    "role": "Денежный показатель",
    "share": True,
}


class ContextTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory(prefix="DAIL dictionary ")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.c = self.enterContext(local_server(self.root))

    def load(self, content=SAMPLE):
        if isinstance(content, str):
            content = content.encode()
        info = self.c.confirm(self.c.upload(content), name="Тестовый проект", oneColumn=True)
        return "/projects/{projectId}/datasets/{datasetId}/versions/1".format(**info)

    def context(self, base, question=QUESTION, status=200, **options):
        return self.c.request(
            "POST", base + "/context", {"question": question, **options}, status=status
        )

    def preview(self, base, question, mode="report", lang="ru", titles=True):
        draft = self.c.request(
            "POST",
            base + "/questions",
            {
                "epoch": 0,
                "question": question,
                "mode": mode,
                "requestId": uuid4().hex,
            },
        )
        return self.c.request(
            "POST",
            base + "/agent-preview",
            {
                "purpose": "report",
                "titles": titles,
                "interpret": True,
                "context": {
                    "section": "analysis",
                    "taskId": draft["id"],
                    "question": question,
                    "lang": lang,
                    "groups": ["size"],
                    "withMeaning": True,
                },
            },
        )

    def test_dictionary_instruction_is_server_owned_even_if_words_match_cells(self):
        base = self.load(
            "Phrase,  City  ,time\nполя,West,early\nодна,South,evening\nстолбца,City,time"
        )
        question = "Что описывает одна строка таблицы и что означают её поля?"
        preview = self.preview(base, question, "dictionary_ai")
        self.assertFalse(preview["blocked"])
        self.assertTrue(preview["token"])
        self.assertEqual(preview["payload"]["task"], "structure")
        self.assertEqual(
            [col["title"] for col in preview["payload"]["columns"]],
            [
                "Phrase",
                "City",
                "time",
            ],
        )
        # A custom (even unsafe) draft must not enter the fixed dictionary task.
        other = self.preview(base, "private@example.test West 12345", "dictionary_ai")
        self.assertEqual(other["prompt"], preview["prompt"])
        self.assertNotIn("private@example.test", other["prompt"])
        hidden = self.preview(base, "What does one row represent?", "dictionary_ai", "en", False)
        self.assertNotEqual(hidden["payload"]["question"], preview["payload"]["question"])
        self.assertFalse(any("title" in c for c in hidden["payload"]["columns"]))
        self.assertTrue(self.preview(base, "private@example.test West 12345")["blocked"])

    def test_omit_only_matched_description_from_report_or_dictionary(self):
        base = self.load("x,other\n10,Aster\n11,Birch")
        card = {**CARD, "description": "Сумма по Aster"}
        self.c.request(
            "POST",
            base + "/dictionary",
            {
                "columnId": "c0",
                "epoch": 0,
                "revision": 0,
                "card": card,
            },
        )
        for mode in ("dictionary_ai", "report"):
            result = self.preview(base, QUESTION, mode)
            self.assertFalse(result["blocked"])
            self.assertIn("unsafeMeaning", result["warnings"])
            self.assertNotIn("matchedText", result)
            col = result["payload"]["columns"][0]
            self.assertNotIn("description", col)
            self.assertEqual(col["unit"], "USD")
            self.assertNotIn("Aster", result["prompt"])
        self.assertEqual(self.c.request("GET", base + "/dictionary")["fields"][0]["card"], card)

    def test_review_uses_unambiguous_aliases_and_rechecks_after_rewording(self):
        base = self.load("Product line, City ,qty\nодна,North,3\nгорода,East,2\nполя,West,4")
        preview = self.preview(base, "Что представляет собой одна строка из таблицы?")
        self.assertFalse(preview["blocked"])
        self.assertEqual(preview["payload"]["task"], "structure")
        self.assertNotIn("одна", preview["payload"]["question"])
        preview = self.preview(base, "Напиши топ-3 бренда для каждого города")
        self.assertFalse(preview["blocked"])
        self.assertEqual(
            preview["payload"]["question"], "Напиши топ-3 бренда для каждого column_02"
        )
        self.assertEqual(preview["payload"]["rankLimit"], 3)
        self.assertNotIn("matchedText", preview)
        preview = self.preview(base, "Для City выбери топ-3 бренда")
        self.assertFalse(preview["blocked"])
        self.assertEqual(preview["payload"]["rankLimit"], 3)
        for q in (
            "Что представляет собой одна строка из таблицы для NORTH?",
            "Напиши топ-3 бренда для каждого города в NORTH",
        ):
            preview = self.preview(base, q)
            self.assertTrue(preview["blocked"])
            self.assertEqual(preview["matchedText"], "NORTH")
            self.assertNotIn("NORTH", json.dumps(preview["payload"]))
            self.assertFalse(preview["token"])
            self.assertFalse(preview["prompt"])

    def test_rank_limit_does_not_unblock_other_numbers_paths_or_values(self):
        base = self.load("Vendor,Zone\nAster,North\nBirch,South\nТоп-4,North")
        for q in (
            "Напиши топ-3 бренда с кодом 3",
            "Напиши топ-4 бренда",
            "Топ-3 и топ-5 брендов",
            "По C:/files напиши топ-2 бренда",
            "Топ-3 бренда для a@example.org",
            "Покажи топ-3 бренда для aSTeR",
            "Возьми топ-1234567 брендов",
        ):
            with self.subTest(question=q):
                result = self.preview(base, q)
                self.assertTrue(result["blocked"])
                self.assertFalse(result["token"])
                self.assertFalse(result["prompt"])

    def test_ordinary_questions_can_resolve_a_colliding_field_without_a_ranking(self):
        base = self.load(
            "Name,City,Day,Channel\nгорода,North,Monday,web\nдень,West,Thursday,app\nканалов,West,Monday,web"
        )
        for question, term, field in (
            ("Сравни города", "города", "column_02"),
            ("В какой день недели больше всего событий?", "день", "column_03"),
            ("Сколько разных каналов?", "каналов", "column_04"),
        ):
            result = self.preview(base, question)
            self.assertFalse(result["blocked"])
            self.assertEqual(result["payload"]["question"], question.replace(term, field))
        ambiguous = self.load("Name,City,Город\nгорода,North,West")
        self.assertTrue(self.preview(ambiguous, "Сравни города")["blocked"])

    def audit(self, base, **settings):
        audits = base + "/audits"
        key = self.c.request("POST", audits, {"settings": settings}, status=202)["id"]
        return self.wait(audits + "/" + key, "state")

    def wait(self, path, key="status"):
        for _ in range(160):
            v = self.c.request("GET", path)
            if v[key] not in ("queued", "running"):
                self.assertEqual(v[key], "done")
                return v
            time.sleep(0.05)
        self.fail("timeout")

    def test_dictionary_revision_source_rename_restart_and_opt_in(self):
        base = self.load("SALES_VALUE,client_code\n10.30,0042\n11.50,0021")
        path = base + "/dictionary"
        fields = self.c.request("GET", path)["fields"]
        self.assertEqual(fields[0]["type"], "decimal")
        self.assertEqual(fields[0]["suggestion"], "monetary_amount")
        self.assertEqual(fields[0]["card"]["semantic"], "unknown")
        self.assertEqual(fields[1]["suggestion"], "identifier")
        edit = {"epoch": 0, "columnId": "c0", "revision": 0, "card": CARD}
        self.assertEqual(self.c.request("POST", path, edit)["revision"], 1)
        self.c.request("POST", path, edit, status=409)
        self.c.request("POST", path, {**edit, "columnId": "c8"}, status=422)
        self.c.request("POST", path, {**edit, "card": {**CARD, "raw": "do not send"}}, status=422)
        minimal = self.context(base)["payload"]
        self.assertEqual(minimal["facts"], [])
        self.assertEqual(minimal["columns"][0], {"id": "column_01", "type": "decimal"})
        full = self.context(base, columns=["c0"], withMeaning=True)["payload"]
        self.assertEqual(
            full["columns"],
            [
                {
                    "id": "column_01",
                    "type": "decimal",
                    "semantic_type": CARD["semantic"],
                    "description": CARD["description"],
                    "role": CARD["role"],
                    "unit": "USD",
                }
            ],
        )
        self.assertNotIn(CARD["label"], json.dumps(full, ensure_ascii=False))
        rename = {"kind": "rename_column", "columnId": "c0", "newName": "Выручка"}
        p = self.c.request("POST", base + "/previews", {"actions": [rename]})
        self.c.request("POST", base + "/previews/" + p["id"] + "/apply", {"key": "saved"})
        self.context(base, status=409)
        self.c.request("POST", path, {**edit, "revision": 1}, status=409)
        v2 = base[:-1] + "2"
        with local_server(self.root) as c:
            f = c.request("GET", v2 + "/dictionary")["fields"][0]
            self.assertEqual(
                (f["original"], f["name"], f["alias"]), ("SALES_VALUE", "Выручка", "column_01")
            )
            self.assertEqual(f["card"], CARD)
            self.assertEqual(
                self.context(v2, "Сравни SALES_VALUE")["replacement"], "Сравни column_01"
            )
            self.assertEqual(self.context(v2, "Поле Выручка")["replacement"], "Поле column_01")
        second = self.load()
        self.assertFalse(
            self.c.request("GET", second + "/dictionary")["fields"][0]["card"]["share"]
        )

    def test_rejects_context_injection_names_values_identifiers_paths(self):
        base = self.load()
        q = self.context(base, "Как проверить CHANNEL и coupon_upc?")
        self.assertTrue(q["blocked"])
        self.assertEqual(q["replacement"], "Как проверить column_05 и column_03?")
        self.assertFalse(self.context(base, q["replacement"])["blocked"])
        for text in (
            "Найди Касса",
            "ONLINE и оНлАЙН",
            "Проверь 0042",
            "phone someone",
            "Пример a@example.org",
            "Тестовый проект",
            "Путь C:/folder/",
            "Пароль в сообщении",
            "То\u200bкен",
            "Что в column_18?",
            "Row 1",
        ):
            with self.subTest(text=text):
                result = self.context(base, text, columns=["c0"])
                self.assertTrue(result["blocked"])
                self.assertEqual(result["payload"]["question"], "")
                self.assertIsNone(result["replacement"])
        for options in (
            {"columns": ["c0", "c0"]},
            {"columns": ["c7"]},
            {"columnId": "foreign"},
            {"columns": []},
            {"groups": ["raw"]},
            {"section": "admin"},
            {"groups": ["size", "size"]},
            {"facts": [{"value": 100}]},
            {"taskId": ""},
        ):
            self.context(base, status=404 if "taskId" in options else 422, **options)
        self.context(base, findingId="made_up", status=404)
        self.context(base, groups=["comparison"], beforeId=888, afterId=1, status=404)

    def test_free_text_in_dictionary_and_sensitive_fields(self):
        base = self.load("qty,secret_key\n10,aaa\n11,bbb")
        path = base + "/dictionary"
        self.c.request(
            "POST", path, {"columnId": "c1", "revision": 0, "epoch": 0, "card": CARD}, status=422
        )
        bad = {**CARD, "description": "Поправка для qty", "role": "a@b.c"}
        self.c.request("POST", path, {"columnId": "c0", "revision": 0, "epoch": 0, "card": bad})
        r = self.context(base, withMeaning=True)
        self.assertIn("unsafeMeaning", r["warnings"])
        self.assertNotIn("description", r["payload"]["columns"][0])
        self.assertNotIn("role", r["payload"]["columns"][0])
        self.c.request(
            "POST",
            path,
            {"columnId": "c0", "revision": 1, "epoch": 0, "card": {**CARD, "description": "aaa"}},
        )
        self.assertTrue(self.context(base, withMeaning=True)["blocked"])
        self.assertFalse(self.context(base)["blocked"])

    def test_audit_projection_hides_small_groups_and_complements(self):
        base = self.load()
        audit = self.audit(base, question="local_private_goal")
        path = base + "/audits/" + audit["id"] + "/findings/exact/decisions"
        self.c.request(
            "POST",
            path,
            {"status": "confirmed", "reason": "local reason", "comment": "sensitive note"},
        )
        review = self.context(
            base,
            auditId=audit["id"],
            section="finding",
            findingId="exact",
            groups=["size", "missing", "duplicates", "quality", "statistics"],
        )
        self.assertFalse(review["blocked"])
        self.assertIn("small", review["warnings"])
        self.assertNotIn("finding", review["payload"])
        wire = json.dumps(review["payload"], ensure_ascii=False)
        for marker in [
            "0042",
            "Касса",
            "Онлайн",
            "channel",
            "household_key",
            "local reason",
            "sensitive note",
            "local_private_goal",
            "Тестовый проект",
            audit["id"],
        ]:
            self.assertNotIn(marker, wire)
        for f in review["payload"]["facts"]:
            self.assertNotIn(f["value"], (1, 2, 3, 4, 7))
            self.assertFalse(f["metric"].startswith("duplicate_"))
        other = self.load()
        self.context(other, auditId=audit["id"], status=404)
        self.context(base, findingId="fake", status=404)

    def test_audit_aggregate_whitelist_and_opt_in_statistics(self):
        base = self.load(
            "qty,place\n" + "".join(f"{i},{'North' if i <= 15 else ''}\n" for i in range(1, 21))
        )
        self.audit(base)
        v = self.context(base, groups=["missing", "quality"])
        metrics = {m["metric"] for m in v["payload"]["facts"]}
        self.assertNotIn("mean", metrics)
        m = next(
            f
            for f in v["payload"]["facts"]
            if f.get("column") == "column_02" and f["metric"] == "missing"
        )
        self.assertEqual((m["value"], m["total"], m["percent"]), (5, 20, 25))
        v = self.context(base, groups=["statistics"])
        numbers = {m["metric"]: m["value"] for m in v["payload"]["facts"]}
        self.assertEqual(set(numbers), {"mean", "std", "median", "q1", "q3", "iqr"})
        self.assertEqual(numbers["mean"], 10.5)
        self.assertEqual(numbers["iqr"], 9.5)
        self.assertEqual(numbers["median"], 10.5)
        v = self.context(base, groups=["statistics", "missing", "duplicates"], columns=["c1"])
        self.assertIn("subset", v["warnings"])
        self.assertNotIn("column_01", json.dumps(v["payload"]))

    def test_group_disclosure_is_atomic_and_authorized(self):
        base = self.load(
            "group_field,n\n" + "".join(f"{'Aster' if i < 9 else 'Birch'},{i}\n" for i in range(10))
        )
        url = base + "/investigations"
        task = self.c.request(
            "POST",
            url,
            {"mode": "quick", "plan": [{"kind": "schema"}, {"kind": "counts", "columnId": "c0"}]},
        )
        self.c.request("POST", url + "/" + task["id"] + "/answer", {})
        self.wait(url + "/" + task["id"])
        r = self.context(base, taskId=task["id"], groups=["counts"])
        self.assertEqual(r["payload"]["facts"], [])
        self.assertIn("small", r["warnings"])
        other = self.load()
        self.context(other, taskId=task["id"], status=404)
        task = self.c.request("POST", url, {"question": "Исследование"})
        review = {
            "context": {"question": "Сравни group_field", "taskId": task["id"]},
            "purpose": "plan",
        }
        r = self.c.request("POST", base + "/agent-preview", review)
        self.assertTrue(r["blocked"])
        self.assertFalse(r["token"])
        self.assertFalse(r["prompt"])

    def test_suppresses_secondary_disclosure(self):
        counts = Counts(100)
        self.assertTrue(counts.allow(35, 15))
        self.assertFalse(counts.allow(38))
        self.assertFalse(counts.allow(53))
        self.assertFalse(counts.allow(48))
        self.assertFalse(counts.allow(99))
        self.assertTrue(counts.allow(50))
        self.assertFalse(Counts(100).allow(15, 15, 68))

    def test_category_ranks_and_version_changes_reveal_no_labels_or_rows(self):
        names = [" Red "] * 5 + ["Red"] * 5 + ["Green"] * 10
        base = self.load("Channel,seq\n" + "".join(f"{n},{i}\n" for i, n in enumerate(names)))
        self.audit(base)
        url = base + "/investigations"
        task = self.c.request(
            "POST",
            url,
            {
                "mode": "quick",
                "plan": [{"kind": "schema"}, {"kind": "counts", "columnId": "c0", "trim": True}],
            },
        )
        self.c.request("POST", url + "/" + task["id"] + "/answer", {})
        self.wait(url + "/" + task["id"])
        r = self.context(base, taskId=task["id"], groups=["counts"])
        facts = r["payload"]["facts"]
        self.assertEqual(
            [(f["group"], f["value"], f["percent"]) for f in facts],
            [
                ("group_A", 10, 50),
                ("group_B", 10, 50),
            ],
        )
        self.assertFalse(any(x in json.dumps(r["payload"]) for x in ["Red", "Green", "Channel"]))
        p = self.c.request(
            "POST",
            base + "/previews",
            {
                "actions": [
                    {"kind": "trim_text", "columnId": "c0"},
                    {"kind": "rename_column", "columnId": "c0", "newName": "Private channel name"},
                ]
            },
        )
        self.c.request("POST", base + "/previews/" + p["id"] + "/apply", {"key": "apply"})
        child = base[:-1] + "2"
        self.audit(child)
        r = self.context(child, section="comparison", beforeId=1, afterId=2, groups=["comparison"])
        self.assertEqual(r["payload"]["operations"], ["rename_column", "trim_text"])
        metrics = {m["metric"]: m["value"] for m in r["payload"]["facts"]}
        self.assertEqual(metrics["changed_rows"], 5)
        self.assertEqual(metrics["changed_cells"], 5)
        self.assertEqual(metrics["after_missing"], 0)
        self.assertNotIn("Private channel", json.dumps(r["payload"]))

    def test_compare_does_not_disclose_a_one_record_change_by_subtraction(self):
        # Five empty + one whitespace-only = six empty after trim.
        # Either marginal on its own exceeds four, but their difference is one.
        cells = [""] * 5 + ["  "] + ["North"] * 14
        base = self.load("place,seq\n" + "".join(f"{n},{i}\n" for i, n in enumerate(cells)))
        self.audit(base)
        p = self.c.request(
            "POST", base + "/previews", {"actions": [{"kind": "trim_text", "columnId": "c0"}]}
        )
        self.c.request("POST", base + "/previews/" + p["id"] + "/apply", {"key": "apply"})
        child = base[:-1] + "2"
        self.audit(child)
        r = self.context(
            child,
            section="comparison",
            beforeId=1,
            afterId=2,
            columns=["c0"],
            groups=["comparison"],
        )
        self.assertIn("small", r["warnings"])
        self.assertEqual(r["payload"]["facts"], [])
