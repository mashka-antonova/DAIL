"""Browser test fixture. Keep FastAPI, consent, validation and DuckDB real."""

import json
import sys
from unittest.mock import patch

from server import codex_transport
from server.__main__ import main


def interpret(prompt, structure, invalid):
    facts = json.loads(prompt.rsplit("DATA\n", 1)[1])["facts"]
    duplicates = next(f for f in facts if f["metric"] == "duplicates" and f["value"] == 0)
    if invalid:
        # A reference to a nonexistent result must never reach the report.
        return json.dumps({"answer": "Неверный вывод [[f99999]].", "limitation": ""})
    if structure:
        # A separate reply distinguishes a conclusion from the initial hypothesis.
        answer = "Вероятно, это записи о продажах."
    else:
        amount = next(f for f in facts if f["metric"] == "sum" and f["value"] == 255.5)
        answer = "Сумма составляет [[" + amount["id"] + "]]."
    answer += " Полных повторов — [[" + duplicates["id"] + "]]."
    return json.dumps({"answer": answer, "limitation": "Сопоставь итог с журналом продаж."})


def invoke(control, prompt, schema):
    assert all(value not in prompt for value in ("Eastern", "Восток", "Запад", "Продажи.csv"))
    control.sending()
    structure = control.job["payload"]["task"] == "structure"
    invalid = "лишние дубли" in control.job["question"]
    if schema["title"] == "Interpretation":
        return interpret(prompt, structure, invalid)
    assert schema["title"] in ("Report", "ResearchPlan")
    expanded = schema["title"] == "ResearchPlan"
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
