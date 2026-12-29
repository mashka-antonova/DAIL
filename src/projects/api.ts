import type { Language, T } from '../core/demo.ts'
import { locale } from '../core/demo.ts'

export const live = location.protocol !== 'file:' && !import.meta.env.DEV
export const pageSize = 50
export const apiRoot = '/api/v1'
export const recordPath = (project: string, table: string) => `/projects/${project}/datasets/${table}`
export type ProjectFields = { name: string; description: string }
export type Summary = ProjectFields & {
  id: string
  createdAt: string
  updatedAt: string
  tableCount: number
}
export type Settings = { encoding: 'utf-8' | 'windows-1251'; delimiter: string }
export type Metadata = Settings & {
  id: string
  name: string
  columns: string[]
  rows: number
  version: string
  bytes: number
  sha256: string
  singleColumn: boolean
  quote: string
}
export type Preview = Metadata & { sample: string[][] }
export type Dataset = Metadata & {
  createdAt: string
  versionCreatedAt: string
  fileName: string
  sourceVersionId: number
  versionId: number
  activeVersionId: number
  epoch: number
  parentId: number | null
  sourceRunId: string | null
}
export type Overview = Omit<Summary, 'tableCount'> & { datasets: Dataset[] }
export type EventItem = {
  id: number
  time: string
  kind:
    | 'import'
    | 'refresh'
    | 'rename_table'
    | 'create'
    | 'propose'
    | 'preview'
    | 'apply'
    | 'cancel'
    | 'activate'
    | 'rollback'
    | 'reject'
    | 'error'
  version: string | null
  inputVersion: number | null
  outputVersion: number | null
  status: string
  source?: Pick<Dataset, 'fileName' | 'rows' | 'bytes'>
  datasetId: string | null
  durationMs: number
}
export type DataPage = {
  datasetId: string
  rows: string[][]
  total: number
  offset: number
  columns: string[]
}
export type Saved = { projectId: string; datasetId: string }
export type Issue = {
  code: string
  row?: number
  column?: number
  limit?: number
  expected?: number
  actual?: number
}
export function problem(error: unknown): Issue {
  return typeof error === 'object' && error && 'code' in error && typeof error.code === 'string'
    ? (error as Issue)
    : { code: 'offline' }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(apiRoot + path, {
    ...init,
    headers: { 'X-DAIL-Client': '1', ...init?.headers },
    cache: 'no-store',
  })
  if (!response.ok) throw await response.json().catch(() => ({ code: 'storage' }))
  return response.json()
}
export const get = <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal })
export const post = <T>(path: string, body: object, signal?: AbortSignal) =>
  request<T>(path, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
export const importsPath = (scope?: string) => (scope ? '/projects/' + scope : '') + '/imports'
export function prepare(
  file: File | { name: string },
  scope: string | undefined,
  settings: Settings,
  signal: AbortSignal,
  draft?: { batch: string; slot: string; previous?: string },
) {
  return request<Preview>(importsPath(scope) + '?' + new URLSearchParams({ ...settings, ...draft }), {
    method: 'POST',
    body: file instanceof File ? file : undefined,
    signal,
    headers: {
      'X-DAIL-Filename': encodeURIComponent(file.name),
      'Content-Type': 'application/octet-stream',
    },
  })
}
export const discard = (token: string) =>
  request('/imports/' + token, { method: 'DELETE', keepalive: true }).catch(() => undefined)
export const number = (n: number, lang: Language) => n.toLocaleString(locale(lang))
export const dimensions = (table: Pick<Metadata, 'rows' | 'columns'>, lang: Language) =>
  (lang === 'ru' ? 'Строк' : 'Rows') +
  ' ' +
  number(table.rows, lang) +
  ' · ' +
  (lang === 'ru' ? 'Столбцов' : 'Columns') +
  ' ' +
  number(table.columns.length, lang)
export const when = (value: string, lang: Language) =>
  new Intl.DateTimeFormat(locale(lang), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value))
export function bytes(size: number, lang: Language) {
  const index = size < 1024 ? 0 : size < 1048576 ? 1 : 2
  const unit = (lang === 'ru' ? ['Б', 'КиБ', 'МиБ'] : ['B', 'KiB', 'MiB'])[index]
  return (size / 1024 ** index).toLocaleString(locale(lang), { maximumFractionDigits: 2 }) + ' ' + unit
}
export const separator = (symbol: string, t: T) =>
  symbol === ','
    ? t('Запятая', 'Comma')
    : symbol === ';'
      ? t('Точка с запятой', 'Semicolon')
      : t('Табуляция', 'Tab')
export function describe(error: Issue, t: T) {
  const answers: Record<string, string> = {
    analysis_busy: t(
      'Сейчас выполняется другой расчёт. Дождись его завершения.',
      'Another calculation is running. Please wait.',
    ),
    analysis_cancelled: t(
      'Расчёт остановлен. Можно изменить вопрос и попробовать снова.',
      'Calculation stopped. Edit your question and try again.',
    ),
    analysis_done: t(
      'Ответ уже сохранён в другой вкладке. Открой его из истории.',
      'Already answered in another tab. Open it from history.',
    ),
    analysis_failed: t(
      'Расчёт не завершён. Проверь поля и условия.',
      'Calculation failed. Check the fields and filters.',
    ),
    assistant_off: t(
      'Помощник отключён. Включи его в настройках.',
      'The assistant is off. Enable it in Settings.',
    ),
    assistant_busy: t(
      'Дождись завершения текущего действия или останови его.',
      'Wait for the current operation to finish or stop it.',
    ),
    assistant_budget: t(
      'Бюджет задачи исчерпан. Можно продолжить вручную.',
      'Task budget reached. Continue manually.',
    ),
    dictionary_changed: t(
      'Словарь изменён. Обнови данные и проверь описание.',
      'The dictionary changed. Refresh and check the description.',
    ),
    version_changed: t(
      'В другой вкладке изменили версию или название таблицы. Обнови страницу и проверь выбор.',
      'The table version or name changed in another tab. Refresh and check your selection.',
    ),
    preview_stale: t(
      'Предпросмотр уже закрыт или версия изменилась. Обнови страницу и создай новый предпросмотр.',
      'The preview is closed or the version changed. Refresh and create a new preview.',
    ),
    preview_expired: t(
      'Прошло 30 минут. Проверь изменения ещё раз.',
      'The 30-minute preview expired. Preview the changes again.',
    ),
    no_changes: t('Изменений нет. Новая версия не нужна.', 'No changes. No new version needed.'),
    export_encoding: t(
      'В таблице есть символы, которых нет в Windows-1251. Выбери UTF-8.',
      'Some characters cannot be saved in Windows-1251. Choose UTF-8.',
    ),
    not_found: t('Данные недоступны. Открой таблицу заново.', 'Data unavailable. Reopen the table.'),
    audit_key: t(
      'Выбери хотя бы один столбец ключа в настройках совпадений.',
      'Choose at least one key column.',
    ),
    audit_constant: t(
      'Выбери, какие поля должны оставаться постоянными.',
      'Select fields that must remain constant.',
    ),
    audit_normalize: t(
      'Выбери хотя бы одно правило сравнения.',
      'Select at least one comparison rule.',
    ),
    audit_busy: t(
      'Сейчас идёт другая проверка. Дождись завершения и повтори запуск.',
      'Another audit is in progress. Wait for it to finish and try again.',
    ),
    audit_changed: t(
      'План изменён в другой вкладке. Обнови страницу перед сохранением.',
      'Another tab changed the plan. Reload before saving.',
    ),
    interrupted: t(
      'Проверку прервал перезапуск DAIL. Запусти её снова.',
      'DAIL restarted during the audit. Run it again.',
    ),
    calculation: t(
      'Не удалось завершить расчёт. Проверь настройки и попробуй снова. Данные и прошлые отчёты сохранены.',
      'Could not finish the calculation. Check the settings and retry. Data and previous reports are safe.',
    ),
    offline: t(
      'Нет связи с DAIL. Открой DAIL.cmd и повтори попытку.',
      'DAIL is offline. Open DAIL.cmd and retry.',
    ),
    project_missing: t(
      'Проект не найден. Открой список проектов.',
      'Project not found. Open the project list.',
    ),
    project_changed: t(
      'Проект изменился в другой вкладке. Обнови страницу и проверь свой выбор.',
      'Another tab changed the project. Refresh and check your selection.',
    ),
    table_missing: t(
      'В этом проекте такой таблицы нет. Вернись к обзору.',
      'Table not found in this project. Return to the overview.',
    ),
    table_name: t(
      'Введи непустое название таблицы, которое ещё не занято в проекте.',
      'Choose a non-empty table name that is not already in use in this project.',
    ),
    refresh_columns: t(
      'Столбцы выгрузки не совпадают со столбцами таблицы. Проверь заголовки и разделитель.',
      'The CSV columns do not match the table. Check headers and delimiter.',
    ),
    different_sources: t(
      'В версиях разные исходные файлы. Сравнить ячейки по номерам строк нельзя.',
      'Different source files. Cells cannot be compared by row position.',
    ),
    expired: t(
      'Время предварительного просмотра истекло. Прочитай файл ещё раз.',
      'Preview expired. Read the file again.',
    ),
    size_limit: t(
      `Файл больше допустимого размера (${(error.limit ?? 0) / 1048576} МиБ). Раздели его на несколько CSV.`,
      `File exceeds ${(error.limit ?? 0) / 1048576} MiB. Split it into smaller CSV files.`,
    ),
    row_limit: t(
      `Слишком много записей. Максимум — ${error.limit}.`,
      `Too many records. Limit — ${error.limit}.`,
    ),
    column_limit: t(
      `Слишком много полей. Допустимо до ${error.limit}. Проверь разделитель.`,
      `Column limit is ${error.limit}. Check the delimiter.`,
    ),
    filename: t('Нужен файл с расширением .csv.', 'Choose a file with a .csv extension.'),
    encoding: t(
      'Не удалось прочитать символы. Попробуй другую кодировку.',
      'Cannot read the characters. Try another encoding.',
    ),
    binary: t(
      'Похоже, это не текстовый CSV. Сохрани файл как CSV в UTF-8.',
      'This looks like a binary file. Save it as UTF-8 CSV.',
    ),
    format: t('Проверь кодировку и разделитель.', 'Check the encoding and delimiter.'),
    width: t(
      `Запись № ${error.row}. Найдено полей — ${error.actual}, в заголовке — ${error.expected}. Проверь разделитель и кавычки.`,
      `Record ${error.row}. Fields found — ${error.actual}, expected — ${error.expected}. Check the delimiter and quotes.`,
    ),
    quotes: t(
      `Проверь кавычки и разделитель ${error.row ? 'в записи № ' + error.row : 'в заголовке'}.`,
      `Check quotes and delimiter in ${error.row ? 'record ' + error.row : 'the header'}.`,
    ),
    empty: t('Файл пуст или отсутствует строка заголовков.', 'File is empty or missing a header row.'),
    empty_header: t(
      error.column ? `Столбец № ${error.column} без названия. Заполни заголовок.` : 'Пустой заголовок.',
      error.column ? `Column ${error.column} needs a name.` : 'Empty header.',
    ),
    duplicate_header: t(
      error.column
        ? `Название столбца № ${error.column} повторяется. Задай разные названия.`
        : 'Повторяющийся заголовок.',
      error.column
        ? `Duplicate name in column ${error.column}. Use unique names.`
        : 'Duplicate header.',
    ),
    one_column: t('Подтверди, что в файле один столбец.', 'Confirm that the file has one column.'),
    project_name: t('Введи название проекта.', 'Enter a project name.'),
    invalid: t('Проверь заполнение полей.', 'Check the form fields.'),
    origin: t('Открой DAIL через DAIL.cmd на этом компьютере.', 'Open DAIL.cmd on this computer.'),
    storage: t(
      'Не удалось прочитать или сохранить данные. Проверь свободное место и доступ к папке DAIL в профиле Windows.',
      'Could not read or save data. Check free disk space and access to DAIL in your Windows profile.',
    ),
  }
  return answers[error.code] ?? answers.storage!
}
