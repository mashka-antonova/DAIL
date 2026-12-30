# Интерфейс DAIL

[main.tsx](main.tsx) подключает React, восстанавливает состояние учебного примера и выбирает страницу. Если в адресе после `#` указан проект, управление переходит в [Projects.tsx](projects/Projects.tsx). На главной и в учебном примере можно работать и с автономной сборкой.

## Где искать нужный код

Панель проекта открывается через [Tools.tsx](tools/Tools.tsx). Внутри неё находятся [словарь и сравнение показателей](tools/metrics/), [сверка выгрузок](tools/reconcile/) и [поиск закономерностей](tools/discovery/). Повтор прежнего расчёта доступен в [сохранённом отчёте](tools/replay/Replay.tsx). На [сквозном примере](../tests/tools.mjs) можно проверить все шесть инструментов командой `node tests/projects.mjs --tools-only --layout` после сборки.

| Задача                        | Точка входа                                                    | Что находится рядом                                                                                                                                                     |
| ----------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Изменить главный экран        | [app/Home.tsx](app/Home.tsx)                                   | [Навигация](app/Navigation.tsx), [язык и тема](app/Toolbar.tsx), [рисунок](app/Artwork.tsx)                                                                             |
| Проверить учебный пример      | [demo/Study.tsx](demo/Study.tsx)                               | [Расчёты](core/analysis.ts), [состояние](core/state.ts), [вывод](demo/Results.tsx), [протокол](core/protocol.ts)                                                        |
| Загрузить или обновить данные | [projects/import/ImportCsv.tsx](projects/import/ImportCsv.tsx) | [Предпросмотр одного файла](projects/import/useCsvPreview.ts), [очередь и черновики](projects/import/useBatchImport.ts), [обновление](projects/import/RefreshTable.tsx) |
| Открыть проект и его таблицы  | [projects/Overview.tsx](projects/Overview.tsx)                 | [Список](projects/ProjectList.tsx), [строки таблицы](projects/TableView.tsx), [управление](projects/Management.tsx)                                                     |
| Проверить качество            | [quality/Quality.tsx](quality/Quality.tsx)                     | [Запуск проверки](quality/useAuditRun.ts), [вкладки](quality/panels/), [настройки](quality/settings/), [просмотр находок](quality/review/)                              |
| Собрать план очистки          | [versions/Preparation.tsx](versions/Preparation.tsx)           | [Рекомендации](versions/prepare/suggestions.ts), [проверка плана](versions/prepare/validation.ts), [предпросмотр и применение](versions/prepare/Workspace.tsx)          |
| Сопоставить две версии        | [versions/Compare.tsx](versions/Compare.tsx)                   | [Изменённые ячейки](versions/compare/Changes.tsx), [графики](versions/compare/Charts.tsx), [исходные записи](versions/compare/Records.tsx)                              |
| Задать вопрос по проекту      | [analysis/Analysis.tsx](analysis/Analysis.tsx)                 | [Диалог с аналитиком](analysis/chat/Analyst.tsx), [ручной расчёт](analysis/manual/Manual.tsx), [согласование отправки по таблице](analysis/review/AgentReview.tsx)      |
| Поработать с одной таблицей   | [assistant/Ask.tsx](assistant/Ask.tsx)                         | [Сообщения](assistant/conversation/), [состав запроса](assistant/context/), [словарь](assistant/dictionary/), [пошаговая проверка](assistant/study/)                    |

## Как проследить путь вопроса

1. Пользователь открывает [таблицу](projects/TableView.tsx) и вводит вопрос. Строки текущей страницы остаются на месте. При отправке [open.ts](analysis/open.ts) передаёт черновик в выбранный режим.
2. [library.ts](projects/library.ts) читает из адреса проект, таблицу, раздел, идентификатор и версию. [Projects.tsx](projects/Projects.tsx) находит таблицу в проекте и открывает раздел.
3. [QuestionInput.tsx](analysis/QuestionInput.tsx) хранит набираемый текст отдельно от отчёта. В диалоге с ИИ [Analyst.tsx](analysis/chat/Analyst.tsx) запрашивает предварительный просмотр. Отправка начинается после [подтверждения](analysis/chat/Confirmation.tsx).
4. [useConversation.ts](analysis/chat/useConversation.ts) получает обновления текущего диалога. [AnalystReport.tsx](analysis/chat/AnalystReport.tsx) показывает вывод и связанные с ним результаты. Расчёты описаны в [карте серверного кода](../server/README.md).

## Что учитывать при изменениях

- [api.ts](projects/api.ts) отвечает за запросы к локальному серверу. Для чтения данных `useResource` из [library.ts](projects/library.ts) отменяет запрос при смене страницы. Ключ запроса должен учитывать все параметры, влияющие на результат.
- В [styles.css](styles.css) закреплён порядок применения стилей. Перемещение компонента между папками сохраняет приоритет его правил. Новые стили раздела подключай здесь.
- [Выравнивание](core/alignment.ts) и [форматирование](projects/format.ts) влияют только на отображение. Например, код `0042` в CSV сохраняет начальные нули. При повторном использовании форматов учитывай язык и точность показателя.
- Названия в плане очистки проверяются вместе. Если поменять местами два заголовка, после обеих правок дублей нет. Этот случай проверяет [тест подготовки](../tests/preparation-ui.test.ts).

## Как проверить интерфейс

Выполни команды из корня проекта после [настройки окружения](../README.md#разработка-в-powershell). Браузерные проверки используют собранный файл `dist/index.html`, временные проекты и заранее подготовленные ответы помощника.

```powershell
pnpm test
pnpm build
pnpm run test:browser --layout
pnpm run test:projects --layout --large
pnpm exec prettier --check "src/**/*.{ts,tsx,css}"
```

[Проверка расположения элементов](../tests/layout.mjs) ищет обрезанные кнопки, выход за границы экрана и смещение чисел. Параметр `--layout` добавляет промежуточные ширины, `--large` проверяет загрузку миллиона строк. Снимки остаются в локальной папке `.checks`.
