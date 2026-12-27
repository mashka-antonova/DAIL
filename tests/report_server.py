"""Browser test fixture. Keep FastAPI, consent, validation and DuckDB real."""

import json
import sys
from unittest.mock import patch

from server import codex_transport
from server.__main__ import main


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
            "reason": "Пропусков [[%s]]. Проверим различия между группами." % missing["id"],
            "checks": [{"kind": "missing_by", "columns": ["column_03", "column_02"]}],
            "calculations": [], "answer": "", "limitation": "",
        }
    rates = {f["value"]: f for f in facts if f["metric"] == "group_missing_pct"}
    assert set(rates) == {10, 30}
    high, low = rates[30], rates[10]
    return {
        "answer": "В группе [[%s]] пропуски встречаются чаще — [[%s]] против [[%s]] в группе [[%s]]." % (
            high["group"], high["id"], low["id"], low["group"],
        ),
        "limitation": "Сравнение долей не объясняет причину различий.",
    }


def invoke(control, prompt, schema):
    assert all(value not in prompt for value in (
        "Eastern", "Восток", "Запад", "Продажи.csv", "Невоград", "Ясенск", "Анкеты.csv",
    ))
    control.sending()
    structure = control.job["payload"]["task"] == "structure"
    invalid = "лишние дубли" in control.job["question"]
    adaptive = "сведения о доходах" in control.job["question"]
    if schema["title"] == "RankingPlan":
        assert control.job["turns"] == 1
        assert control.job["payload"]["rankLimit"] == 2
        assert [c["title"] for c in control.job["payload"]["columns"][:3]] == [
            "vendor_name", "market", "billed_amount"
        ]
        unique = "уникальных клиентов" in control.job["question"]
        return json.dumps({
            "kind": "ranking", "category": "column_01", "group": "column_02",
            "metric": "distinct" if unique else "sum",
            "measure": "column_04" if unique else "column_03",
            "explanation": ("Охват клиентов не зависит от числа повторных заказов." if unique else
                            "Общая выручка учитывает стоимость всех заказов поставщика."),
            "limitation": "Сравниваем поставщиков внутри одного региона.",
        })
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
        return json.dumps({
            "kind": "metrics", "explanation": "Проверим, как часто отсутствует доход.",
            "checks": [{"kind": "coverage", "columns": ["column_03"]}],
            "limitation": "", "calculations": [], "evidence": [], "descriptions": [],
        })
    checks = {"checks": [{"kind": "duplicates", "columns": []}]} if expanded else {}
    if structure:
        return json.dumps({
            **checks,
            "kind": "structure", "explanation": "Вероятно, строка описывает продажу товара.",
            "limitation": "Проверь, может ли заказ включать несколько позиций.",
            "calculations": [], "descriptions": [{"column": "column_03", "meaning": "Выручка от продажи."}],
            "evidence": ["column_01", "column_03", "column_04"],
        })
    if "лучше" in prompt:
        return json.dumps({
            **({"checks": []} if expanded else {}),
            "kind": "clarification", "explanation": "Сравнить выручку или количество продаж?",
            "limitation": "", "calculations": [], "evidence": [], "descriptions": [],
        })
    if invalid:
        return json.dumps({
            **checks,
            "kind": "metrics", "explanation": "Проверим полные повторы строк.",
            "limitation": "", "calculations": [], "evidence": [], "descriptions": [],
        })
    focus = {
        "metric": "sum", "measure": "column_03", "group": "column_02", "period": "none",
        "sort": "desc", "limit": 10, "filters": [],
    }
    if expanded:
        focus["group"] = None
    return json.dumps({
        **checks,
        "kind": "metrics", "explanation": "Сравним общую выручку и среднюю сумму.",
        "limitation": "Состав продаж может различаться.",
        "calculations": [focus, {**focus, "metric": "avg"}], "descriptions": [], "evidence": [],
    })


if __name__ == "__main__":
    if "--data-dir" not in sys.argv:
        raise SystemExit("Use the temporary browser-test directory.")
    with patch.object(codex_transport, "invoke", invoke), patch.object(
        codex_transport, "check_cli", return_value=(None, "fixture")
    ):
        main()
