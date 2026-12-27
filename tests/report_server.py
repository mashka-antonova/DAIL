"""Browser test fixture. Keep FastAPI, consent, validation and DuckDB real."""

import json
import sys
from unittest.mock import patch

from server import codex_transport
from server.__main__ import main
from server.report_agent import REPORT_SCHEMA


def invoke(control, prompt, schema):
    assert schema == REPORT_SCHEMA and "Eastern" not in prompt
    control.sending()
    if control.job["payload"]["task"] == "structure":
        return json.dumps({
            "kind": "structure", "explanation": "Вероятно, строка описывает продажу товара.",
            "limitation": "Проверь, может ли заказ включать несколько позиций.",
            "calculations": [], "descriptions": [{"column": "column_03", "meaning": "Выручка от продажи."}],
            "evidence": ["column_01", "column_03", "column_04"],
        })
    if "лучше" in prompt:
        return json.dumps({
            "kind": "clarification", "explanation": "Сравнить выручку или количество продаж?",
            "limitation": "", "calculations": [], "evidence": [], "descriptions": [],
        })
    focus = {
        "metric": "sum", "measure": "column_03", "group": "column_02", "period": "none",
        "sort": "desc", "limit": 10, "filters": [],
    }
    return json.dumps({
        "kind": "metrics", "explanation": "Сравним общую выручку и среднюю сумму по регионам.",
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
