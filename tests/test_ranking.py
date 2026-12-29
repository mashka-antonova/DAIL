"""Synthetic top-N questions use the local snapshot only."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from server.analysis.ranking import find_ranking, rank_field, rank_limit, run_ranking
from server.codex import transport as codex_transport
from server.core.errors import Problem
from tests.local_server import local_server

QUESTION = "Топ-3 самых популярных жанра в каждом городе?"
NATURAL = "Напиши топ-3 жанра для каждого города"
CSV = b"""  userID;genre;  City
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
"""


class RankingQuestions(unittest.TestCase):
    def setUp(self):
        guard = self.enterContext(
            patch.object(codex_transport, "invoke", side_effect=AssertionError)
        )
        self.addCleanup(guard.assert_not_called)
        root = Path(self.enterContext(TemporaryDirectory()))
        self.client = self.enterContext(local_server(root))
        ids = self.client.confirm(self.client.upload(CSV), name="Synthetic")
        self.path = "/projects/{projectId}/datasets/{datasetId}/versions/1/questions".format(**ids)

    def ask(self, question=QUESTION, mode="auto", **params):
        return self.client.request(
            "POST",
            self.path,
            {
                "epoch": 0,
                "question": question,
                "requestId": uuid4().hex,
                "mode": mode,
                **params,
            },
        )

    def test_screenshot_question_counts_listeners_separately_and_reopens(self):
        expected = {
            "category": "c1",
            "group": "c2",
            "limit": 3,
            "listener": "c0",
            "excluded": 3,
            "groupCount": 2,
            "basis": "reach",
            "groups": [
                {
                    "label": "North",
                    "items": [
                        {"label": "rock", "count": 2},
                        {"label": "blues", "count": 1},
                        {"label": "jazz", "count": 1},
                    ],
                },
                {
                    "label": "South",
                    "items": [
                        {"label": "hip hop", "count": 1},
                        {"label": "pop", "count": 1},
                    ],
                },
            ],
        }
        for mode in ("auto", "review"):
            item = self.ask(NATURAL, mode=mode)
            self.assertEqual(item["result"]["ranking"], expected)
            self.assertIsNone(item["reason"])
            self.assertNotIn("runId", item["result"])
        with patch("server.analysis.questions.run_ranking", side_effect=AssertionError):
            saved = self.client.request("GET", self.path + "/" + item["id"])
        self.assertEqual(saved, item)
        manual = self.ask(mode="manual", spec={"metric": "count"})
        self.assertNotIn("ranking", manual["result"])

    def test_explicit_ai_does_not_run_a_local_ranking(self):
        for mode in ("report", "ai"):
            draft = self.ask(NATURAL, mode=mode)
            self.assertIsNone(draft["result"])
            preview = self.client.request(
                "POST",
                self.path.removesuffix("/questions") + "/agent-preview",
                {
                    "purpose": "report",
                    "titles": True,
                    "interpret": True,
                    "deep": True,
                    "context": {"question": NATURAL, "section": "analysis", "taskId": draft["id"]},
                },
            )
            self.assertFalse(preview.get("localRanking"))
            self.assertTrue(preview["token"])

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
            self.assertEqual(
                (played["basis"], played["listener"], played["excluded"]), ("explicit", None, 2)
            )
            self.assertEqual(played["groups"][0]["items"][0], {"label": "pop", "count": 3})

    def test_empty_ids_use_plays_only_when_metric_is_implicit(self):
        sample = "user_id;genre;city\n;pop;North\n ;pop;North\nx;rock;\n"
        ids = self.client.confirm(self.client.upload(sample.encode()), name="Blank IDs")
        self.path = "/projects/{projectId}/datasets/{datasetId}/versions/1/questions".format(**ids)
        automatic = self.ask()["result"]["ranking"]
        self.assertEqual((automatic["basis"], automatic["listener"]), ("no_listener", None))
        self.assertEqual(automatic["groups"][0]["items"][0], {"label": "pop", "count": 2})
        explicit = self.ask("Топ-3 жанров по уникальным слушателям в каждом городе")["result"][
            "ranking"
        ]
        self.assertEqual((explicit["basis"], explicit["listener"]), ("explicit", "c0"))
        self.assertEqual(explicit["groups"], [])

    def test_distinct_listener_metric_and_old_draft(self):
        q = "Топ 1 жанров в каждом городе по числу уникальных слушателей"
        # A question saved by an older release had only an incomplete proposal.
        with patch("server.analysis.questions.find_ranking", return_value=None):
            draft = self.ask(q)
        self.assertIsNone(draft["result"])
        preview = self.client.request(
            "POST",
            self.path.removesuffix("/questions") + "/agent-preview",
            {
                "purpose": "report",
                "titles": True,
                "interpret": True,
                "deep": True,
                "context": {"question": q, "section": "analysis", "taskId": draft["id"]},
            },
        )
        self.assertTrue(preview["localRanking"])
        self.assertFalse(preview["token"])
        result = self.client.request(
            "POST",
            self.path + "/" + draft["id"] + "/local",
            {
                "epoch": 0,
                "requestId": uuid4().hex,
            },
        )["result"]["ranking"]
        self.assertEqual(result["listener"], "c0")
        self.assertEqual(result["basis"], "explicit")
        self.assertEqual(result["excluded"], 3)
        self.assertEqual(
            result["groups"],
            [
                {"label": "North", "items": [{"label": "rock", "count": 2}]},
                {"label": "South", "items": [{"label": "hip hop", "count": 1}]},
            ],
        )

    def test_bounded_display_preserves_real_number_of_groups(self):
        rows = [f"City{i:03};Rock" for i in range(120)]
        ids = self.client.confirm(
            self.client.upload(("city;genre\n" + "\n".join(rows)).encode()), name="Many"
        )
        self.path = "/projects/{projectId}/datasets/{datasetId}/versions/1/questions".format(**ids)
        result = self.ask("Top 20 genres per city")["result"]["ranking"]
        self.assertEqual((result["groupCount"], result["excluded"]), (120, 0))
        self.assertEqual(len(result["groups"]), 50)

    def test_numeric_measure_ranks_by_sum_not_row_count(self):
        sample = """vendor;market;billed
Beta;East;10,25
Beta;East;0,75
Gamma;East;11
Alpha;East;9.5
Alpha;East;bad
Alpha;West;-4
Beta;West;-3,25
Beta;West;
;North;35
Alpha;;40
"""
        ids = self.client.confirm(self.client.upload(sample.encode()), name="Suppliers")
        self.path = "/projects/{projectId}/datasets/{datasetId}/versions/1/questions".format(**ids)
        spec = {
            "category": "c0",
            "group": "c1",
            "measure": "c2",
            "listener": None,
            "limit": 2,
            "basis": "model",
        }
        with patch("server.analysis.questions.find_ranking", return_value=spec):
            ranking = self.ask("Топ-2 поставщиков в каждом регионе по сумме выручки")["result"][
                "ranking"
            ]
        self.assertEqual(
            ranking,
            {
                **spec,
                "groupCount": 2,
                "excluded": 4,
                "groups": [
                    {
                        "label": "East",
                        "items": [{"label": "Beta", "count": 11}, {"label": "Gamma", "count": 11}],
                    },
                    {
                        "label": "West",
                        "items": [
                            {"label": "Beta", "count": -3.25},
                            {"label": "Alpha", "count": -4},
                        ],
                    },
                ],
            },
        )


class RankingParser(unittest.TestCase):
    def test_limit_is_independent_of_the_prefix_and_headers(self):
        for question, digits in (
            (NATURAL, "3"),
            ("Для каждой группы определи топ — 5 категорий", "5"),
            ("What would the top 100 vendors be?", "100"),
            ("Пожалуйста, вычисли ТОП‑1 «Категория» по региону", "1"),
        ):
            match = rank_limit(question)
            self.assertEqual(match[1], digits)
            self.assertEqual(
                question[: match.start(1)] + question[match.end(1) :],
                question.replace(digits, "", 1),
            )
        for question in (
            "Стоп-3 жанров",
            "Desktop 3 items",
            "Top-0 markets",
            "Топ-1234567 строк",
            "Top-101 names",
            "Топ-3,5 выдачи",
            "Топ-3/7 названий",
            "Топ-3-123-45-67",
            "Топ-3 городов и топ-5 регионов",
        ):
            self.assertIsNone(rank_limit(question), question)

    def test_untrimmed_headers_and_natural_request(self):
        columns = ["  userID", "Track", "artist", "genre", "  City  ", "time", "Day"]
        self.assertEqual(rank_field(columns, "ГОРОДА"), "c4")
        self.assertIsNone(rank_field(columns + ["Город"], "города"))
        self.assertEqual(
            find_ranking({"columns": columns}, NATURAL),
            {
                "category": "c3",
                "group": "c4",
                "limit": 3,
                "listener": "c0",
                "basis": "reach",
            },
        )

    def test_variants(self):
        for columns, question, basis in [
            (["жанр", "Город"], "Покажи топ 3 жанров по городам", "no_listener"),
            (["Genre", "city"], "Топ‑3 самых популярных жанра в каждом городе", "no_listener"),
            (["genre", " city "], "Top 3 most popular genres in each city?", "no_listener"),
            (["Товар", "регион"], "Топ-3 товаров в каждом регионе", "frequency"),
            (["Product", "Region"], "Top 3 products per region", "frequency"),
            (["Тип заказа", "Офис"], "Топ-3 «Тип заказа» для каждого «Офис»", "frequency"),
            (["Блюдо", "Меню"], "Сформируй мне топ-3 «Блюдо» для каждого «Меню»", "frequency"),
            (["Routes", "Depot"], "Please give me the top 3 routes per depot", "frequency"),
        ]:
            with self.subTest(question=question):
                self.assertEqual(
                    find_ranking({"columns": columns}, question),
                    {
                        "category": "c0",
                        "group": "c1",
                        "limit": 3,
                        "listener": None,
                        "basis": basis,
                    },
                )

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
            "Топ-3 жанров в Москве",
            "Топ-3 жанров в каждом городе за год",
            "Топ-3 жанра в каждом городе, где цена > 5",
            "Топ-101 жанра в каждом городе",
            "Топ-0 жанров в каждом городе",
            "Топ-3 жанра в каждом городе без повторов",
            "Top 5 genres per city by unique listeners",
            "Top 5 genres in each city in 2024",
            "За год напиши топ-3 жанра для каждого города",
            "В Москве топ-3 жанра для каждого города",
            "Для клиента 42 топ-3 жанра в каждом городе",
            "Топ-3 жанра в каждом городе по сумме продаж",
            "Исключи топ-3 жанра для каждого города",
            "Летний топ-3 жанра для каждого города",
        ):
            self.assertIsNone(find_ranking({"columns": ["genre", "city"]}, text), text)
        self.assertIsNone(find_ranking({"columns": ["genre", "Genre", "City"]}, QUESTION))
        self.assertIsNone(
            find_ranking({"columns": ["product", "revenue"]}, "Top 3 products by revenue")
        )
        for part in [
            {"category": "c0;DROP TABLE src"},
            {"limit": -1},
            {"listener": "c8"},
            {"measure": "c0; DROP TABLE src"},
            {"measure": "c1"},
            {"group": None},
            {"listener": "c2", "measure": "c3"},
        ]:
            with self.assertRaises(Problem):
                run_ranking(
                    None,
                    {"columns": ["genre", "city", "ID", "price"]},
                    {
                        "category": "c0",
                        "group": "c1",
                        "listener": None,
                        "limit": 3,
                        **part,
                    },
                    None,
                )
