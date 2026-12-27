"""Synthetic top-N questions use the local snapshot only."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from server import codex_transport
from server.import_csv import Problem
from server.ranking import find_ranking, run_ranking
from tests.local_server import local_server


QUESTION = "Топ-3 самых популярных жанра в каждом городе?"
CSV = """  userID;genre;  City
a;pop;North
a;pop;North
a;pop;North
b;rock;North
c;rock;North
d;jazz;North
e;blues;North
a;pop;South
b;hip hop;South
b;hip hop;South
;hip hop;South
a; ;South
b;pop;
""".encode()


class RankingQuestions(unittest.TestCase):
    def setUp(self):
        guard = self.enterContext(patch.object(codex_transport, "invoke", side_effect=AssertionError))
        self.addCleanup(guard.assert_not_called)
        root = Path(self.enterContext(TemporaryDirectory()))
        self.client = self.enterContext(local_server(root))
        ids = self.client.confirm(self.client.upload(CSV), name="Synthetic")
        self.path = "/projects/{projectId}/datasets/{datasetId}/versions/1/questions".format(**ids)

    def ask(self, question=QUESTION, mode="report", **params):
        return self.client.request("POST", self.path, {
            "epoch": 0, "question": question, "requestId": uuid4().hex, "mode": mode, **params,
        })

    def test_screenshot_question_counts_listeners_separately_and_reopens(self):
        expected = {
            "category": "c1", "group": "c2", "limit": 3, "listener": "c0",
            "excluded": 3, "groupCount": 2, "basis": "reach",
            "groups": [
                {"label": "North", "items": [
                    {"label": "rock", "count": 2},
                    {"label": "blues", "count": 1},
                    {"label": "jazz", "count": 1},
                ]},
                {"label": "South", "items": [
                    {"label": "hip hop", "count": 1},
                    {"label": "pop", "count": 1},
                ]},
            ],
        }
        for mode in ("report", "auto", "review", "ai"):
            item = self.ask(mode=mode)
            self.assertEqual(item["result"]["ranking"], expected)
            self.assertIsNone(item["reason"])
            self.assertNotIn("runId", item["result"])
        with patch("server.questions.run_ranking", side_effect=AssertionError):
            saved = self.client.request("GET", self.path + "/" + item["id"])
        self.assertEqual(saved, item)
        manual = self.ask(mode="manual", spec={"metric": "count"})
        self.assertNotIn("ranking", manual["result"])

    def test_explicit_plays_override_reach_and_change_winner(self):
        # A listener played pop three times. Two listeners played rock once each.
        reach = self.ask()["result"]["ranking"]
        self.assertEqual(reach["groups"][0]["items"][0], {"label": "rock", "count": 2})
        for question in (
            "Топ-3 жанров в каждом городе по числу прослушиваний",
            "Топ-3 жанра по строкам в каждом городе",
            "Top 3 genres by plays per city",
        ):
            played = self.ask(question)["result"]["ranking"]
            self.assertEqual((played["basis"], played["listener"], played["excluded"]),
                             ("explicit", None, 2))
            self.assertEqual(played["groups"][0]["items"][0], {"label": "pop", "count": 3})

    def test_empty_ids_use_plays_only_when_metric_is_implicit(self):
        sample = "user_id;genre;city\n;pop;North\n ;pop;North\nx;rock;\n"
        ids = self.client.confirm(self.client.upload(sample.encode()), name="Blank IDs")
        self.path = "/projects/{projectId}/datasets/{datasetId}/versions/1/questions".format(**ids)
        automatic = self.ask()["result"]["ranking"]
        self.assertEqual((automatic["basis"], automatic["listener"]), ("no_listener", None))
        self.assertEqual(automatic["groups"][0]["items"][0], {"label": "pop", "count": 2})
        explicit = self.ask("Топ-3 жанров по уникальным слушателям в каждом городе")["result"]["ranking"]
        self.assertEqual((explicit["basis"], explicit["listener"]), ("explicit", "c0"))
        self.assertEqual(explicit["groups"], [])

    def test_distinct_listener_metric_and_old_draft(self):
        q = "Топ 1 жанров в каждом городе по числу уникальных слушателей"
        # A question saved by an older release had only an incomplete proposal.
        with patch("server.questions.find_ranking", return_value=None):
            draft = self.ask(q)
        self.assertIsNone(draft["result"])
        preview = self.client.request("POST", self.path.removesuffix("/questions") + "/agent-preview", {
            "purpose": "report", "titles": True, "interpret": True, "deep": True,
            "context": {"question": q, "section": "analysis", "taskId": draft["id"]},
        })
        self.assertTrue(preview["localRanking"])
        self.assertFalse(preview["token"])
        result = self.client.request("POST", self.path + "/" + draft["id"] + "/local", {
            "epoch": 0, "requestId": uuid4().hex,
        })["result"]["ranking"]
        self.assertEqual(result["listener"], "c0")
        self.assertEqual(result["basis"], "explicit")
        self.assertEqual(result["excluded"], 3)
        self.assertEqual(result["groups"], [
            {"label": "North", "items": [{"label": "rock", "count": 2}]},
            {"label": "South", "items": [{"label": "hip hop", "count": 1}]},
        ])

    def test_bounded_display_preserves_real_number_of_groups(self):
        rows = [f"City{i:03};Rock" for i in range(120)]
        ids = self.client.confirm(self.client.upload(
            ("city;genre\n" + "\n".join(rows)).encode()
        ), name="Many")
        self.path = "/projects/{projectId}/datasets/{datasetId}/versions/1/questions".format(**ids)
        result = self.ask("Top 20 genres per city")["result"]["ranking"]
        self.assertEqual((result["groupCount"], result["excluded"]), (120, 0))
        self.assertEqual(len(result["groups"]), 50)


class RankingParser(unittest.TestCase):
    def test_variants(self):
        for columns, question, basis in [
            (["жанр", "Город"], "Покажи топ 3 жанров по городам", "no_listener"),
            (["Genre", "city"], "Топ‑3 самых популярных жанра в каждом городе", "no_listener"),
            (["genre", " city "], "Top 3 most popular genres in each city?", "no_listener"),
            (["Товар", "регион"], "Топ-3 товаров в каждом регионе", "frequency"),
            (["Product", "Region"], "Top 3 products per region", "frequency"),
            (["Тип заказа", "Офис"], "Топ-3 «Тип заказа» для каждого «Офис»", "frequency"),
        ]:
            with self.subTest(question=question):
                self.assertEqual(find_ranking({"columns": columns}, question), {
                    "category": "c0", "group": "c1", "limit": 3, "listener": None, "basis": basis,
                })

    def test_reach_is_limited_to_music_and_unambiguous_listener_ids(self):
        data = {"columns": ["userID", "city", "artist", "track", "genre", "product"]}
        for text in ["Топ 2 артистов в каждом городе", "Top 3 tracks per city", QUESTION]:
            self.assertEqual(find_ranking(data, text)["basis"], "reach")
        other = find_ranking(data, "Top 5 products per city")
        self.assertEqual((other["basis"], other["listener"]), ("frequency", None))
        data["columns"].append("Listener ID")
        self.assertEqual(find_ranking(data, QUESTION)["basis"], "no_listener")
        self.assertIsNone(find_ranking(data, "Top 3 genres by unique listeners per city"))

    def test_ambiguity_and_unsupported_filters_are_not_silently_removed(self):
        for text in (
            "Топ-3 жанров в Москве", "Топ-3 жанров в каждом городе за год",
            "Топ-3 жанра в каждом городе, где цена > 5", "Топ-101 жанра в каждом городе",
            "Топ-0 жанров в каждом городе", "Топ-3 жанра в каждом городе без повторов",
            "Top 5 genres per city by unique listeners", "Top 5 genres in each city in 2024",
        ):
            self.assertIsNone(find_ranking({"columns": ["genre", "city"]}, text), text)
        self.assertIsNone(find_ranking({"columns": ["genre", "Genre", "City"]}, QUESTION))
        self.assertIsNone(find_ranking({"columns": ["product", "revenue"]}, "Top 3 products by revenue"))
        for part in [{"category": "c0;DROP TABLE src"}, {"limit": -1}, {"listener": "c3"}]:
            with self.assertRaises(Problem):
                run_ranking(None, {"columns": ["genre", "city"]}, {
                    "category": "c0", "group": "c1", "listener": None, "limit": 3, **part,
                }, None)
