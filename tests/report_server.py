"""Browser test fixture. Keep FastAPI, consent, validation and DuckDB real."""

import json
import sys
from unittest.mock import patch

from server.__main__ import main
from server.codex import transport as codex_transport


def interpret(facts, structure, invalid):
    duplicates = next(f for f in facts if f["metric"] == "duplicates" and f["value"] == 0)
    if invalid:
        # A reference to a nonexistent result must never reach the report.
        return {"answer": "Неверный вывод [[f99999]].", "limitation": ""}
    if structure:
        # A separate reply distinguishes a conclusion from the initial hypothesis.
        answer = "Вероятно, это записи о продажах."
    else:
        amount = next(f for f in facts if f["metric"] == "sum" and f["value"] == 255.5)
        answer = "Сумма составляет [[" + amount["id"] + "]]."
    answer += " Полных повторов — [[" + duplicates["id"] + "]]."
    return {"answer": answer, "limitation": "Сопоставь итог с журналом продаж."}


def investigate(facts, stage):
    if stage == "Review":
        missing = next(f for f in facts if f["metric"] == "missing" and f["value"] == 20)
        assert not any(f["metric"] == "group_missing_pct" for f in facts)
        return {
            "kind": "deepen",
            "reason": f"Пропусков [[{missing['id']}]]. Проверим различия между группами.",
            "checks": [{"kind": "missing_by", "columns": ["column_03", "column_02"]}],
            "calculations": [],
            "answer": "",
            "limitation": "",
        }
    rates = {f["value"]: f for f in facts if f["metric"] == "group_missing_pct"}
    assert set(rates) == {10, 30}
    high, low = rates[30], rates[10]
    return {
        "answer": (
            f"В группе [[{high['group']}]] пропуски встречаются чаще — [[{high['id']}]] "
            f"против [[{low['id']}]] в группе [[{low['group']}]]."
        ),
        "limitation": "Сравнение долей не объясняет причину различий.",
    }


def analyst(control, data):
    """Only simulate model decisions. The real server executes and verifies results."""
    control.sending()
    q, results = data["question"], data["results"]
    reply = dict(
        kind="query",
        method="Проверим показатели по группам.",
        answer="",
        queries=[],
        limitations=[],
        next=[],
        memory="",
    )
    sql, chart = "", "bar"
    if "лучше" in q:
        return json.dumps({**reply, "kind": "clarify", "answer": "Сравнить суммы или число строк?"})
    if "жанра" in q:
        sql = (
            "SELECT c1, c3, count(distinct c0) AS охват FROM t1 GROUP BY c1,c3 "
            "QUALIFY row_number() OVER (PARTITION BY c1 ORDER BY охват DESC, c3) <= 3 "
            "ORDER BY c1, охват DESC, c3"
        )
        chart = "table"
    elif "доходах" in q:
        if not results:
            sql = "SELECT count(*) - count(c2) AS пробелы FROM t1"
            chart = "kpi"
        elif len(results) == 1:
            assert results[0]["rows"] == [[20]]
            sql = (
                "SELECT c1, 100.0 * (count(*) - count(c2)) / count(*) AS доля, "
                "count(*) - count(c2) AS пропуски, count(*) AS всего FROM t1 GROUP BY c1 ORDER BY c1"
            )
    elif "поставщиков" in q:
        metric = "count(distinct c3)" if "уникальных" in q else "sum(num(c2))"
        sql = (
            f"SELECT c1, c0, {metric} AS показатель FROM t1 GROUP BY c1,c0 "
            "QUALIFY row_number() OVER (PARTITION BY c1 ORDER BY показатель DESC,c0) <= 2 "
            "ORDER BY c1,показатель DESC,c0"
        )
    elif "связь" in q:
        sql = "SELECT count(*) AS пары FROM t1 JOIN t2 ON t1.c0 = t2.c0"
        chart = "kpi"
    elif "среднее" in q:
        assert data["previous"] and data["agreements"] and data["tables"][1]["focus"]
        sql = "SELECT avg(num(c2)) AS среднее FROM t2"
        chart = "kpi"
    elif "шаг" in q:
        if len(results) < 3:
            sql = f"SELECT count(c{len(results)}) AS заполнено FROM t2"
            chart = "kpi"
    else:
        assert len(data["tables"]) == 2 and "Выручка" in str(data["tables"])
        sql = (
            "SELECT trim(c1) AS регион, sum(num(c2)) AS выручка FROM t2 GROUP BY 1 ORDER BY 2 DESC"
        )
        reply["memory"] = "Выручка определяется суммой продаж."
    if sql and (not results or ("доходах" in q or "шаг" in q)):
        reply["queries"] = [
            dict(sql=sql, chart=chart, title="Проверка данных", reason="Сравним группы.")
        ]
    else:
        assert all(r["rows"] for r in results)
        if len(results) == 2:
            answer = "Пропусков [[1:1:1]]. [[2:1:1]] — [[2:1:2]]%, [[2:2:1]] — [[2:2:2]]%."
        elif "лишние дубли" in q:
            answer = "Неверный вывод [[1:99:2]]."
        elif len(results[0]["columns"]) == 2:
            answer = "Лидер — [[1:1:1]], выручка [[1:1:2]]."
        else:
            answer = "Результат — [[1:1:1]]."
        reply.update(
            kind="answer",
            answer=answer,
            limitations=["Сравнение не объясняет причины."],
            next=["А теперь среднее?"],
        )
    return json.dumps(reply)


def invoke(control, prompt, schema):
    if schema["title"] == "DeepDecision":
        data = json.loads(prompt.rsplit("DATA\n", 1)[1])
        assert data["depth"] == "deep"
        control.sending()
        decision = dict(
            kind="query",
            method="Сравнили долю пропусков внутри каждого города.",
            answer="",
            queries=[],
            limitations=[],
            next=[],
            memory="",
            overview=0,
            hypotheses=[],
            recommendations=[],
        )
        if not data["results"]:
            decision["queries"].append(
                dict(
                    title="Пропуски по городам",
                    reason="Сравнить группы с учётом их размера.",
                    chart="bar",
                    sql='SELECT c1, count(*) AS всего, round(100.0*(count(*)-count(c2))/count(*),2) AS "Доля, %" FROM t1 GROUP BY c1 ORDER BY 1',
                )
            )
        else:
            decision.update(
                kind="answer",
                overview=1,
                answer="Доля пропусков дохода выше в первом городе. [[1:1:1]] — [[1:1:3]]%, [[1:2:1]] — [[1:2:3]]%.",
                hypotheses=[
                    dict(
                        title="Доля пропусков различается по городам",
                        status="supported",
                        explanation="Доля пропусков [[1:1:3]]% против [[1:2:3]]%. В группах [[1:1:2]] и [[1:2:2]] записей.",
                        limitation="Сравнение не объясняет механизм пропусков.",
                    ),
                    dict(
                        title="Дело в методе сбора",
                        status="insufficient",
                        explanation="Нет сведений о каналах сбора данных.",
                        limitation="Нужен журнал загрузки.",
                    ),
                ],
                recommendations=[
                    dict(
                        action="Сверить анкеты с журналом загрузки.",
                        basis="В первом городе отсутствует [[1:1:3]]% значений.",
                        risk="Часть анкет могла не требовать ответа.",
                        metric="Доля заполненных анкет по каналам.",
                    )
                ],
            )
        return json.dumps(decision)
    if schema["title"] == "AnalystDecision":
        return analyst(control, json.loads(prompt.rsplit("DATA\n", 1)[1]))
    assert all(
        value not in prompt
        for value in (
            "Eastern",
            "Восток",
            "Запад",
            "Продажи.csv",
            "Невоград",
            "Ясенск",
            "Анкеты.csv",
        )
    )
    control.sending()
    structure = control.job["payload"]["task"] == "structure"
    invalid = "лишние дубли" in control.job["question"]
    adaptive = "сведения о доходах" in control.job["question"]
    if schema["title"] == "RankingPlan":
        assert control.job["turns"] == 1
        assert control.job["payload"]["rankLimit"] == 2
        assert [c["title"] for c in control.job["payload"]["columns"][:3]] == [
            "vendor_name",
            "market",
            "billed_amount",
        ]
        unique = "уникальных клиентов" in control.job["question"]
        return json.dumps(
            {
                "kind": "ranking",
                "category": "column_01",
                "group": "column_02",
                "metric": "distinct" if unique else "sum",
                "measure": "column_04" if unique else "column_03",
                "explanation": (
                    "Охват клиентов не зависит от числа повторных заказов."
                    if unique
                    else "Общая выручка учитывает стоимость всех заказов поставщика."
                ),
                "limitation": "Сравниваем поставщиков внутри одного региона.",
            }
        )
    if schema["title"] in ("Interpretation", "Review"):
        facts = json.loads(prompt.rsplit("DATA\n", 1)[1])["facts"]
        if adaptive:
            return json.dumps(investigate(facts, schema["title"]))
        answer = interpret(facts, structure, invalid)
        if schema["title"] == "Review":
            answer.update(kind="answer", reason="", checks=[], calculations=[])
        return json.dumps(answer)
    assert schema["title"] in ("Report", "ResearchPlan")
    expanded = schema["title"] == "ResearchPlan"
    if adaptive:
        assert expanded
        return json.dumps(
            {
                "kind": "metrics",
                "explanation": "Проверим, как часто отсутствует доход.",
                "checks": [{"kind": "coverage", "columns": ["column_03"]}],
                "limitation": "",
                "calculations": [],
                "evidence": [],
                "descriptions": [],
            }
        )
    checks = {"checks": [{"kind": "duplicates", "columns": []}]} if expanded else {}
    if structure:
        return json.dumps(
            {
                **checks,
                "kind": "structure",
                "explanation": "Вероятно, строка описывает продажу товара.",
                "limitation": "Проверь, может ли заказ включать несколько позиций.",
                "calculations": [],
                "descriptions": [{"column": "column_03", "meaning": "Выручка от продажи."}],
                "evidence": ["column_01", "column_03", "column_04"],
            }
        )
    if "лучше" in prompt:
        return json.dumps(
            {
                **({"checks": []} if expanded else {}),
                "kind": "clarification",
                "explanation": "Сравнить выручку или количество продаж?",
                "limitation": "",
                "calculations": [],
                "evidence": [],
                "descriptions": [],
            }
        )
    if invalid:
        return json.dumps(
            {
                **checks,
                "kind": "metrics",
                "explanation": "Проверим полные повторы строк.",
                "limitation": "",
                "calculations": [],
                "evidence": [],
                "descriptions": [],
            }
        )
    focus = {
        "metric": "sum",
        "measure": "column_03",
        "group": "column_02",
        "period": "none",
        "sort": "desc",
        "limit": 10,
        "filters": [],
    }
    if expanded:
        focus["group"] = None
    return json.dumps(
        {
            **checks,
            "kind": "metrics",
            "explanation": "Сравним общую выручку и среднюю сумму.",
            "limitation": "Состав продаж может различаться.",
            "calculations": [focus, {**focus, "metric": "avg"}],
            "descriptions": [],
            "evidence": [],
        }
    )


if __name__ == "__main__":
    if "--data-dir" not in sys.argv:
        raise SystemExit("Use the temporary browser-test directory.")
    with (
        patch.object(codex_transport, "invoke", invoke),
        patch.object(codex_transport, "check_cli", return_value=(None, "fixture")),
    ):
        main()
