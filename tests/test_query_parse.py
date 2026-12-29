"""Local question routing on synthetic dictionaries. No files or AI calls."""

import unittest
from copy import deepcopy

from server.analysis.parser import infer

RU = ["Дата", "Регион", "Продажи", "Товар", "Покупатель", "Цена", "Канал", "Статус"]
EN = ["ORDER_DATE", "Region", "SALES_VALUE", "Product", "customer_id", "price", "channel", "status"]
FIELDS = [
    {"type": t} for t in ("date", "text", "decimal", "text", "text", "decimal", "text", "text")
]


class Questions(unittest.TestCase):
    def plan(self, question, previous=None, names=RU, fields=FIELDS):
        spec, reason = infer({"columns": names}, question, fields, previous)
        self.assertIsNone(reason, (question, spec))
        return spec

    def test_sidebar_suggestions(self):
        for question, metric, measure, group in [
            ("Сумма «Продажи» по «Регион»", "sum", "c2", "c1"),
            ("Число записей по «Регион»", "count", None, "c1"),
            ("Уникальные значения «Покупатель»", "distinct", "c4", None),
            ("Сумма «Продажи» по месяцам", "sum", "c2", "c0"),
            ("Средняя цена для каждого товара", "avg", "c5", "c3"),
            ("Сколько строк в таблице?", "count", None, None),
            ("Какая медиана цены по каналам?", "median", "c5", "c6"),
            ("Максимальная цена", "max", "c5", None),
            ("Минимальная цена", "min", "c5", None),
        ]:
            with self.subTest(question=question):
                spec = self.plan(question)
                self.assertEqual(
                    (spec["metric"], spec["measure"], spec["group"]), (metric, measure, group)
                )

    def test_local_aliases_ranking_and_english(self):
        for question, metric, measure, group, limit in [
            ("Какова сумма продаж по регионам?", "sum", "c2", "c1", 10),
            ("Топ 5 товаров по сумме продаж", "sum", "c2", "c3", 5),
            ("Сколько уникальных покупателей?", "distinct", "c4", None, 10),
            ("Какой регион лидирует по сумме продаж?", "sum", "c2", "c1", 10),
            ("What is the total SALES_VALUE by channel?", "sum", "c2", "c6", 10),
            ("Sum of Sales by Region", "sum", "c2", "c1", 10),
            ("Record count by Region", "count", None, "c1", 10),
            ("Unique values of Customer", "distinct", "c4", None, 10),
            ("Top 3 channels by SALES_VALUE", "sum", "c2", "c6", 3),
            ("How many unique customers per region?", "distinct", "c4", "c1", 10),
        ]:
            with self.subTest(question=question):
                spec = self.plan(question, names=EN)
                self.assertEqual(
                    (spec["metric"], spec["measure"], spec["group"], spec["limit"]),
                    (metric, measure, group, limit),
                )

    def test_monthly_and_follow_up(self):
        first = self.plan("Покажи выручку по месяцам")
        self.assertEqual(
            first,
            {
                "metric": "sum",
                "measure": "c2",
                "group": "c0",
                "period": "month",
                "sort": "key",
                "limit": 100,
                "filters": [],
            },
        )
        second = self.plan("А теперь среднее", first)
        self.assertEqual(second, {**first, "metric": "avg"})
        third = self.plan("А теперь по «Регион»", second)
        self.assertEqual(third, {**second, "period": "none", "group": "c1", "sort": "desc"})
        self.assertEqual(self.plan("А теперь по месяцам", third), second)
        self.assertEqual(self.plan("А теперь по каналам", third)["group"], "c6")
        self.assertEqual(self.plan("Динамика продаж по годам")["period"], "year")
        self.assertEqual(self.plan("Show quarterly sales", names=EN)["period"], "quarter")
        self.assertEqual(self.plan("Show daily sales", names=EN)["period"], "day")

    def test_filter_values_are_parameters_not_commands(self):
        for question, col, op, value in [
            ("Покажи строки, где Цена > 100", "c5", "gt", "100"),
            ("Покажи строки, где «Продажи» > 0", "c2", "gt", "0"),
            ("Show rows where Sales > 0", "c2", "gt", "0"),
            ("Покажи строки с ценой выше 10,50", "c5", "gt", "10,50"),
            ("Покажи строки, где покупатель = 0010", "c4", "eq", "0010"),
            ("Покажи строки где Статус не заполнен", "c7", "empty", ""),
            ("Покажи строки, где Дата до 2025-01-01", "c0", "before", "2025-01-01"),
            ("Show rows where ORDER_DATE after 01.02.2025", "c0", "after", "01.02.2025"),
            ("Покажи строки, где Регион содержит «Юг»", "c1", "contains", "Юг"),
            ("Покажи строки, где Канал = « Сайт »", "c6", "eq", " Сайт "),
            (
                'Show rows where status = "O\'Brien; DROP TABLE data"',
                "c7",
                "eq",
                "O'Brien; DROP TABLE data",
            ),
        ]:
            with self.subTest(question=question):
                spec = self.plan(question, names=EN)
                self.assertEqual(spec["metric"], "rows")
                self.assertEqual(spec["filters"], [{"column": col, "op": op, "value": value}])

    def test_continuation_does_not_change_previous_or_unrelated_tasks(self):
        previous = self.plan("Сумма продаж по каналам, где Регион = Урал и Цена >= 0")
        saved = deepcopy(previous)
        self.assertEqual(
            saved["filters"],
            [
                {"column": "c1", "op": "eq", "value": "Урал"},
                {"column": "c5", "op": "gte", "value": "0"},
            ],
        )
        self.assertEqual(self.plan("А теперь среднее", previous)["filters"], saved["filters"])
        self.assertEqual(self.plan("А теперь без фильтра", previous)["filters"], [])
        self.assertEqual(self.plan("Сколько строк?", previous)["filters"], [])
        self.assertEqual(previous, saved)

    def test_dictionary_labels_and_duplicate_names(self):
        spec = self.plan(
            "Среднее «Сумма по чеку»", names=["X"], fields=[{"card": {"label": "Сумма по чеку"}}]
        )
        self.assertEqual((spec["metric"], spec["measure"]), ("avg", "c0"))
        for question, names, expected in [
            ("Сумма продаж по месяцам", ["Дата начала", "Дата конца", "Продажи"], "date"),
            ("Сумма продаж по месяцам", ["Продажи"], "date"),
            ("Сумма продаж по регионам", ["Продажи", "Регион", " Регион "], "group"),
            ("Сколько уникальных покупателей?", ["Покупатель ID", "Покупатель ФИО"], "measure"),
            ("Сколько уникальных заказов?", ["Дата заказа", "Цена"], "measure"),
        ]:
            with self.subTest(question=question, names=names):
                _, reason = infer({"columns": names}, question, [])
                self.assertEqual(reason, expected)

    def test_leaders_and_partial_plans(self):
        rank = self.plan("В каком регионе больше всего продаж?")
        self.assertEqual((rank["metric"], rank["group"], rank["measure"]), ("sum", "c1", "c2"))
        bottom = self.plan("В каком регионе меньше всего продаж?")
        self.assertEqual(bottom["sort"], "asc")
        spec, reason = infer({"columns": RU}, "Средняя цена по магазинам", FIELDS)
        self.assertEqual((reason, spec["metric"], spec["measure"]), ("group", "avg", "c5"))
        spec, reason = infer({"columns": ["Продажи"]}, "Сумма продаж по месяцам", [])
        self.assertEqual((reason, spec["metric"], spec["measure"]), ("date", "sum", "c0"))

    def test_unclear_requests_require_a_decision(self):
        for question in [
            "Цена по регионам",
            "Самая успешная кампания",
            "Сумма прибыли по месяцам",
            "Почему продажи упали?",
            "Сумма продаж за 2025 год",
            "Сумма продаж в Москве",
            "Сумма продаж по месяцам и регионам",
            "Покажи выручку по неизвестному столбцу",
            "Доля продаж по каналам",
            "Покажи строки где Цена > 100 или Регион = Урал",
            "Покажи строки где Регион = «Юг» или Регион = «Север»",
            "Покажи 20 строк где Цена > 100",
            "Сумма продаж где Цена >= 100 и неизвестное поле = X",
            "Покажи строки где Цена > 10 и Цена < 20 и Регион = Урал и Статус = A и Канал = Б",
            "Сумма продаж, где Цена от 10 до 20",
            "Top 500 products by sales",
        ]:
            with self.subTest(question=question):
                _, reason = infer({"columns": RU}, question, FIELDS)
                self.assertIsNotNone(reason)
