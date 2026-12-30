# Серверная часть DAIL

Начни с [app.py](app.py). Функция `create_app` собирает локальное приложение, подключает разделы и останавливает фоновые задачи при выходе. [Точка входа](__main__.py) отвечает за запуск в Windows и открытие браузера. Интерфейс находится в [src](../src/).

## Где искать нужный код

Для [инструментов аналитика](../docs/tools.md) начни с [формул и редакций](tools/metrics/), [вычислений и сценариев](tools/calculation/), [сверки](tools/reconcile/) и [поиска закономерностей](tools/discovery/). В [контекст запроса](analyst/metrics.py) попадают разрешённые редакции, при смене правил прежние ответы остаются локальными. [Повтор сохранённого запроса](tools/replay.py) использует тот же проверяющий модуль SQL, что и ИИ-аналитик.

| Задача | С чего начать | Пример проверки |
|---|---|---|
| Добавить CSV или восстановить загрузку | [projects/api.py](projects/api.py) → [uploads.py](projects/uploads.py) → [import_csv.py](projects/import_csv.py). Пакетные черновики хранит [import_drafts.py](projects/import_drafts.py). | [Прерывание и повторный запуск](../tests/test_import_drafts.py) |
| Проверить рабочую версию таблицы | [projects/catalog.py](projects/catalog.py) управляет проектами. [metadata.py](projects/metadata.py) читает версии, [dictionary.py](projects/dictionary.py) хранит согласованные описания полей. | [Список и отдельная таблица](../tests/test_project_metadata.py) |
| Найти пропуски и дубликаты | [quality/engine.py](quality/engine.py) запускает проверки. [profile.py](quality/profile.py) собирает статистику, [missing.py](quality/missing.py) считает совместные пропуски, [evidence.py](quality/evidence.py) находит исходные строки. | [Сверка с прямым подсчётом](../tests/test_missing_matrix.py) |
| Сформировать отчёт аудита | [reports/builder.py](reports/builder.py) выбирает разделы и формат. [document.py](reports/document.py) управляет отображением, [charts.py](reports/charts.py) строит графики. | [Содержимое и скрытие данных](../tests/test_reports.py) |
| Очистить таблицу или заменить выгрузку | [preparation/versions.py](preparation/versions.py) хранит версии. [transforms.py](preparation/transforms.py) применяет операции к строкам, [refresh.py](preparation/refresh.py) сопоставляет столбцы нового CSV. | [Проверка обновления](../tests/test_refresh.py) |
| Понять ручной расчёт | [analysis/parser.py](analysis/parser.py) предлагает параметры, [fields.py](analysis/fields.py) находит столбцы, [engine.py](analysis/engine.py) проверяет и исполняет расчёт. | [Разбор вопросов](../tests/test_query_parse.py) и [результаты](../tests/test_query_engine.py) |
| Изменить пошаговую проверку | [studies/plan.py](studies/plan.py) проверяет план, [service.py](studies/service.py) выполняет шаги, [results.py](studies/results.py) собирает протокол. | [Планы и повторные запуски](../tests/test_investigations.py) |
| Изменить диалог по проекту | [analyst/service.py](analyst/service.py) отвечает за подтверждение и историю, [worker.py](analyst/worker.py) за ход анализа, [plan.py](analyst/plan.py) за формат ответа и подстановку проверенных значений. | [Гипотезы и история](../tests/test_analyst.py) |
| Разобраться в подсказке для одной таблицы | [assistant/context.py](assistant/context.py) выбирает сведения по задаче, [projection.py](assistant/projection.py) отбирает разрешённые показатели, [service.py](assistant/service.py) управляет обращениями. | [Состав отправки](../tests/test_assistant_context.py) |
| Проверить подключение по подписке | [codex/transport.py](codex/transport.py) работает с процессом Codex, [policy.py](codex/policy.py) проверяет вход, ограничения и лимиты. | [Подставной сеанс Codex](../tests/test_codex.py) |

## Как пройти от вопроса до числа в отчёте

Возьмём вопрос «Почему упала конверсия?» из [контрольного примера](../docs/qa-review.md).

1. [Интерфейс](../src/analysis/chat/Analyst.tsx) показывает перед отправкой вопрос, глубину исследования и состав запроса. После подтверждения начинается работа с выбранными версиями.
2. [Инструкции глубокого анализа](analyst/skills/deep.md) помогают выбрать проверки. [План SQL](analyst/sql/plan.py) проверяет допустимость запроса. [Проверка связей](analyst/sql/joins.py) считает совпадения, [lineage.py](analyst/sql/lineage.py) выясняет, из какой таблицы взят показатель и возможен ли повторный счёт.
3. [Исполнитель](analyst/sql/sandbox.py) считает локально. Результат проверки одной и той же связи можно использовать для нескольких показателей в одной сессии. Каждый запрос отдельно проходит проверку, разрешение на объединение остаётся за пользователем.
4. Если есть два сопоставимых периода и одинаковые группы, [mix.py](analyst/mix.py) пересчитывает доли второго периода при составе первого. Из 80% визитов группы А и 20% группы Б получаем 0,8 × 95% + 0,2 × 50% = 86%.
5. Функция `render` в [plan.py](analyst/plan.py) проверяет ссылки на ячейки результатов. [Карточка отчёта](../src/analysis/chat/AnalystReport.tsx) показывает вывод, основания, ограничения и переходы к расчётам.

## Что важно сохранить при изменениях

- SQLite хранит историю и принадлежность версий проекту. Данные каждой версии лежат в отдельном файле Parquet. [Проверка актуальности](projects/metadata.py) учитывает смену версии даже после возврата к прежней таблице.
- Исходные ячейки остаются строками. Правила преобразования чисел и дат для расчётов общие в [core/sql_values.py](core/sql_values.py). Проверяй и ручной расчёт, и запросы аналитика.
- [core/contracts.py](core/contracts.py) задаёт правила проверки входных полей. [core/errors.py](core/errors.py) и [http_policy.py](http_policy.py) отвечают за ошибки, которые можно показать в браузере без содержимого ячеек.
- При изменении правил распознавания сверяй и сводные числа, и конкретные записи. Например, два столбца с одинаковым количеством пропусков могут иметь пропуски в разных строках.

## Как проверить изменения

Команды выполняются из корня проекта в PowerShell после [подготовки окружения](../README.md#разработка-в-powershell). Тесты работают на временных данных. Ответы ИИ в тестах заданы заранее.

```powershell
pnpm run test:server
pnpm test
pnpm build
pnpm run test:browser
pnpm run test:projects --large
```

Отдельную группу тестов можно запустить быстрее.

```powershell
& "$env:LOCALAPPDATA\DAIL\venv\Scripts\python.exe" -E -B -X utf8 -m unittest tests.test_missing_matrix
```

Стиль Python описан в [pyproject.toml](../pyproject.toml). Для разработки использован Ruff 0.17.8. Это отдельный инструмент, для работы приложения устанавливать его не требуется. Если он доступен в терминале, обе проверки ниже только читают исходники.

```powershell
ruff check server tests
ruff format --check server tests
```
