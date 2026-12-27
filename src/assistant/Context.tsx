import { useEffect, useRef, useState } from 'react'
import type { Language, T } from '../core/demo.ts'
import { useDail } from '../ui.tsx'
import { get, post, problem, recordPath, type Dataset, type Issue } from '../projects/api.ts'
import { useResource } from '../projects/library.ts'
import { Loading, Notice } from '../projects/shared.tsx'
import { label } from '../quality/words.ts'
import './context.css'

const semantics = {
  unknown: ['Не определено', 'Unknown'],
  identifier: ['Идентификатор', 'Identifier'],
  category: ['Категория', 'Category'],
  numeric: ['Числовой показатель', 'Numeric measure'],
  monetary_amount: ['Денежная величина', 'Monetary amount'],
  quantity: ['Количество', 'Quantity'],
  percentage: ['Процент', 'Percentage'],
  date: ['Дата', 'Date'],
  datetime: ['Дата и время', 'Date and time'],
  boolean: ['Логический признак', 'Boolean'],
  geography: ['Географический признак', 'Geography'],
  text: ['Текст', 'Text'],
} as const

const roles = {
  identifier: ['Связь записей', 'Record linkage'],
  measure: ['Показатель', 'Measure'],
  dimension: ['Группировка', 'Grouping'],
  time: ['Временная шкала', 'Time axis'],
  text: ['Описание', 'Description'],
  unknown: ['Не определена', 'Unknown'],
} as const

type Card = {
  label: string
  semantic: keyof typeof semantics
  description: string
  unit: string
  role: string
  share: boolean
}
export type Field = {
  columnId: string
  alias: string
  type: string
  name: string
  original: string
  suggestion: keyof typeof semantics
  suggestedRole: keyof typeof roles
  sensitive: boolean
  revision: number
  card: Card
}
export type Entries = { fields: Field[]; sample: number; audited: boolean; epoch: number }
type DictProps = { data: Dataset; columnId?: string | null }

export function useEntries(data: Dataset, open = true) {
  const { library } = useDail()
  const base = recordPath(library.id!, data.id) + '/versions/' + data.versionId
  const path = base + '/dictionary'
  const state = useResource<Entries>(open ? path : '', (signal) => get(path, signal))
  return { ...state, base, path }
}

export function Dictionary(props: DictProps) {
  const { t } = useDail()
  const [open, toggle] = useState(false)
  const { data, columnId } = props
  const { value, error, refresh, path } = useEntries(data, open)
  return (
    <details className="dict-card" onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>{t('Словарь данных', 'Data dictionary')}</summary>
      {open &&
        (error ? (
          <Notice error={error} retry={refresh} />
        ) : value ? (
          <DictionaryEditor
            key={path + '/' + columnId}
            path={path}
            entries={value}
            data={data}
            columnId={columnId}
            refresh={refresh}
          />
        ) : (
          <Loading />
        ))}
    </details>
  )
}

type SingleField = {
  suggestion?: { text: string; semantic: Card['semantic']; ai: boolean }
  onSaved: (field: Field) => void
  onDraft: (description?: string) => void
}

export function DictionaryEditor({
  data,
  entries,
  path,
  columnId,
  refresh,
  single,
}: DictProps & { entries: Entries; path: string; refresh: () => void; single?: SingleField }) {
  const { t, state } = useDail()
  const [current, select] = useState(columnId)
  const [fields, setFields] = useState(entries.fields)
  const field = fields.find((f) => f.columnId === current) ?? fields[0]!
  const suggestion = single?.suggestion
  // Only an untouched entry can start with a suggestion. Never replace a draft on a rerun.
  const [drafts, draft] = useState<Record<string, Card | undefined>>(() =>
    suggestion && !field.revision
      ? {
          [field.columnId]: {
            ...field.card,
            description: suggestion.text,
            semantic: suggestion.semantic,
            share: false,
          },
        }
      : {},
  )
  const [saved, mark] = useState<string>()
  const [busy, working] = useState(false)
  const [error, fail] = useState<Issue>()
  const id = field.columnId
  const card = drafts[id] ?? field.card
  const onDraft = single?.onDraft
  useEffect(() => onDraft?.(drafts[id]?.description), [drafts, id, onDraft])
  const [roleRu, roleEn] = roles[field.suggestedRole]
  const role = t(roleRu, roleEn)
  const edit = (values: Partial<Card>) => {
    mark(undefined)
    draft({ ...drafts, [id]: { ...card, ...values } })
  }
  async function save() {
    working(true)
    fail(undefined)
    try {
      const result = await post<{ revision: number }>(path, {
        columnId: id,
        revision: field.revision,
        epoch: entries.epoch,
        card,
      })
      const updated = { ...field, revision: result.revision, card }
      setFields(fields.map((f) => (f.columnId === id ? updated : f)))
      single?.onSaved(updated)
      draft({ ...drafts, [id]: undefined })
      mark(id)
      window.dispatchEvent(new CustomEvent('dail-dictionary-updated', { detail: path }))
    } catch (e) {
      fail(problem(e))
    } finally {
      working(false)
    }
  }
  const properties = (
    <>
      <dl className="dict-meta">
        <div>
          <dt>{t('Исходное название', 'Source name')}</dt>
          <dd>{field.original}</dd>
        </div>
        <div>
          <dt>{t('Метка для ИИ', 'Alias for AI')}</dt>
          <dd>
            <code>{field.alias}</code>
          </dd>
        </div>
        <div>
          <dt>{t('Тип значений', 'Value type')}</dt>
          <dd>{label(field.type, t)}</dd>
        </div>
      </dl>
      <p className="dict-note">
        {entries.audited
          ? t(
              'Тип значений определён по аудиту этой версии.',
              'Value type from the audit of this version.',
            )
          : t(
              'Тип оценён по первым записям. Проверено',
              'Type estimated from the first records. Checked',
            ) +
            ' ' +
            entries.sample.toLocaleString(state.lang) +
            ' ' +
            t('из', 'of') +
            ' ' +
            data.rows.toLocaleString(state.lang) +
            '.'}
      </p>
      <label>
        {t('Понятное название', 'Display name')}
        <input
          value={card.label}
          maxLength={120}
          disabled={busy}
          placeholder={t('Видно только тебе', 'Only visible to you')}
          onChange={(e) => edit({ label: e.target.value })}
        />
      </label>
      <div className="dict-pair">
        <label>
          {t('Единица измерения', 'Unit')}
          <input
            value={card.unit}
            disabled={busy}
            maxLength={50}
            onChange={(e) => edit({ unit: e.target.value })}
          />
        </label>
        <label>
          {t('Роль в анализе', 'Role in analysis')}
          <input
            value={card.role}
            disabled={busy}
            maxLength={100}
            onChange={(e) => edit({ role: e.target.value })}
          />
        </label>
      </div>
    </>
  )
  return (
    <div className="dict-stack">
      {!single && (
        <>
          <p className="dict-note">
            {t(
              'Опиши только нужные столбцы. Словарь общий для всех версий этой таблицы, включая переименованные поля.',
              'Describe only the fields you need. This dictionary follows the same columns across versions and renames.',
            )}
          </p>
          <label>
            {t('Столбец словаря', 'Dictionary field')}
            <select value={id} disabled={busy} onChange={(e) => select(e.target.value)}>
              {fields.map((f) => (
                <option key={f.columnId} value={f.columnId}>
                  {f.name}
                  {f.card.label ? ' · ' + f.card.label : ''} · {f.alias}
                  {drafts[f.columnId] ? ' *' : ''}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      <label>
        {t('Что означает столбец', 'What this column means')}
        <textarea
          value={card.description}
          disabled={busy}
          maxLength={500}
          rows={2}
          placeholder={t(
            'Например, сумма продажи товара',
            'For example, the sale amount for a product',
          )}
          onChange={(e) => edit({ description: e.target.value })}
        />
      </label>
      {suggestion && suggestion.text !== card.description && (
        <div className="dict-caution">
          <b>
            {suggestion.ai
              ? t('Предложение ИИ', 'AI suggestion')
              : t('Предложение DAIL', 'DAIL suggestion')}
          </b>
          <p>{suggestion.text}</p>
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => edit({ description: suggestion.text, share: false })}
          >
            {t('Подставить в черновик', 'Use in draft')}
          </button>
        </div>
      )}
      {(card.semantic === 'quantity' || field.suggestion === 'quantity') && !card.description && (
        <div className="dict-line">
          <span>{t('Что здесь посчитано?', 'What is counted here?')}</span>
          {[
            t('Количество товаров', 'Items purchased'),
            t('Количество заказов', 'Order count'),
            t('Количество дней', 'Day count'),
          ].map((text) => (
            <button
              key={text}
              className="link"
              type="button"
              disabled={busy}
              onClick={() => edit({ description: text })}
            >
              {text}
            </button>
          ))}
        </div>
      )}
      <label>
        {t('Смысловой тип', 'Semantic type')}
        <select
          disabled={busy}
          value={card.semantic}
          onChange={(e) => edit({ semantic: e.target.value as Card['semantic'] })}
        >
          {Object.entries(semantics).map(([key, [ru, en]]) => (
            <option key={key} value={key}>
              {t(ru, en)}
            </option>
          ))}
        </select>
      </label>
      {!suggestion && field.suggestion !== 'unknown' && (
        <p className="dict-note">
          {t('Предположение DAIL', 'DAIL suggestion')} ·{' '}
          {t(semantics[field.suggestion][0], semantics[field.suggestion][1])} · {role}{' '}
          {(field.suggestion !== card.semantic || !card.role) && (
            <button
              className="link"
              disabled={busy}
              type="button"
              onClick={() => edit({ semantic: field.suggestion, role: card.role || role })}
            >
              {t('Использовать', 'Use suggestion')}
            </button>
          )}
        </p>
      )}
      {single ? (
        <details className="dp-properties">
          <summary>{t('Название, единица измерения и роль', 'Name, unit and role')}</summary>
          <div className="dict-stack">{properties}</div>
        </details>
      ) : (
        properties
      )}
      <label className="dict-check">
        <input
          type="checkbox"
          checked={card.share && !field.sensitive}
          disabled={busy || field.sensitive}
          onChange={(e) => edit({ share: e.target.checked })}
        />
        {t('Разрешить описание для помощника', 'Allow description for the assistant')}
      </label>
      <p className="dict-note">
        {field.sensitive
          ? t(
              'DAIL распознал чувствительный заголовок. Описание останется здесь.',
              'DAIL recognised a sensitive header. Its description stays local.',
            )
          : t(
              'Можно передать описание, тип, единицу и роль поля. Перед отправкой проверь текст.',
              'You can include the semantic type, description, unit and role in a request with meanings. Review the text before sending.',
            )}
      </p>
      {error?.code === 'dictionary_changed' ? (
        <p className="dict-caution" role="alert">
          {t(
            'Словарь изменён в другой вкладке. Скопируй правки и обнови карточку.',
            'The dictionary changed in another tab. Copy your edits before reloading.',
          )}
          <button type="button" className="link" onClick={refresh}>
            {t('Обновить карточку', 'Reload entry')}
          </button>
        </p>
      ) : (
        error && <Notice error={error} />
      )}
      <div className="dict-line">
        <button
          type="button"
          className="outline"
          disabled={!drafts[id] || busy}
          onClick={() => void save()}
        >
          {busy ? t('Сохраняю…', 'Saving…') : t('Сохранить в словаре', 'Save to dictionary')}
        </button>
        {saved === id && <span role="status">{t('Сохранено на компьютере', 'Saved locally')}</span>}
        {drafts[id] && (
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => draft({ ...drafts, [id]: undefined })}
          >
            {t('Сбросить правки', 'Discard changes')}
          </button>
        )}
      </div>
      {!single && Object.values(drafts).some(Boolean) && (
        <p className="dict-note">
          {t(
            'Несохранённые поля отмечены звёздочкой. Сохрани их перед закрытием.',
            'Unsaved fields have a star. Save them before closing.',
          )}
        </p>
      )}
    </div>
  )
}

export type SharedFact = {
  id: string
  metric: string
  value: number
  total?: number
  percent?: number
  column?: string
  group?: string
  code?: string
}

function metricName(key: string, t: T): string {
  const labels: Record<string, [string, string]> = {
    rows: ['Записи', 'Records'],
    answer_count: ['Число записей', 'Record count'],
    answer_distinct: ['Уникальные значения', 'Distinct values'],
    answer_sum: ['Сумма', 'Sum'],
    answer_avg: ['Среднее', 'Average'],
    answer_median: ['Медиана', 'Median'],
    columns: ['Столбцы', 'Columns'],
    complete_rows: ['Полные записи', 'Complete records'],
    duplicate_participants: ['Участники совпадений', 'Matching records'],
    duplicate_repeats: ['Повторы сверх первой записи', 'Repeats after the first'],
    duplicate_groups: ['Группы совпадений', 'Matching groups'],
    repeats: ['Полные повторы', 'Exact repeats'],
    missing: ['Пропуски', 'Missing values'],
    distinct: ['Разных значений среди заполненных', 'Distinct non-missing values'],
    issue_rows: ['Записи с замечанием', 'Records with a finding'],
    shared_issues_by_severity: ['Переданные замечания по критичности', 'Shared issues by severity'],
    shared_issues_by_status: ['Переданные замечания по статусу', 'Shared issues by status'],
    category_rows: ['Записи в группе', 'Group size'],
    changed_rows: ['Затронутые записи', 'Records affected'],
    changed_cells: ['Изменённые ячейки', 'Changed cells'],
    mean: ['Среднее', 'Mean'],
    median: ['Медиана', 'Median'],
    std: ['Стандартное отклонение', 'Standard deviation'],
    q1: ['Первый квартиль', 'First quartile'],
    q3: ['Третий квартиль', 'Third quartile'],
    iqr: ['Межквартильный размах', 'Interquartile range'],
  }
  for (const [p, ru, en] of [
    ['preview_', 'Предпросмотр', 'Preview'],
    ['before_', 'До', 'Before'],
    ['after_', 'После', 'After'],
  ] as const) {
    if (key.startsWith(p)) return t(ru, en) + ' · ' + metricName(key.slice(p.length), t)
  }
  const pair = labels[key]
  return pair ? t(...pair) : key
}

export function factLabel(fact: SharedFact, data: Dataset, t: T, groupNames?: (string | null)[]) {
  const field = fact.column && data.columns[Number(fact.column.slice(7)) - 1]
  const group =
    fact.group === 'other'
      ? t('Остальные', 'Other')
      : fact.group === 'missing'
        ? t('Пропуски', 'Missing')
        : (groupNames?.[Number(fact.group?.slice(6)) - 1] ??
          fact.group?.replace('group_', t('Группа ', 'Group ')))
  const method: Record<string, string> = {
    raw_unique: t('Точные значения без повторов', 'Exact labels without repeats'),
    raw_all: t('Точные значения', 'Exact labels'),
    trim_unique: t('Без крайних пробелов и повторов', 'Trimmed labels without repeats'),
    trim_all: t('Без крайних пробелов', 'Trimmed labels'),
  }
  return [
    field,
    metricName(fact.metric, t),
    group,
    fact.code && (method[fact.code] ?? label(fact.code, t)),
  ]
    .filter(Boolean)
    .join(' · ')
}

export function factText(fact: SharedFact, data: Dataset, t: T, groupNames?: (string | null)[]) {
  const fmt = (n: number) => n.toLocaleString(t('ru-RU', 'en-US'), { maximumSignificantDigits: 12 })
  return (
    factLabel(fact, data, t, groupNames) +
    ' · ' +
    fmt(fact.value) +
    (fact.total != null ? t(' из ', ' of ') + fmt(fact.total) : '') +
    (fact.percent != null ? ' · ' + fmt(fact.percent) + ' %' : '')
  )
}

const groupLabels = {
  answer: ['Сводка текущего ответа без названий групп', 'Current answer without group labels'],
  size: ['Размер таблицы', 'Table size'],
  missing: ['Сводка пропусков', 'Missing values'],
  duplicates: ['Сводка совпадений', 'Duplicates'],
  quality: ['Уникальность, форматы, аномалии и правила', 'Uniqueness, formats, outliers and rules'],
  statistics: ['Описательная статистика', 'Descriptive statistics'],
  counts: ['Частоты групп из исследования', 'Group counts from this study'],
  comparison: ['Подготовка и сравнение версий', 'Preparation and version comparison'],
} as const
type Group = keyof typeof groupLabels
type Scope = {
  taskId: string
  section: string
  columnId?: string | null
  findingId?: string | null
  auditId?: string | null
  beforeId?: number
  afterId?: number
}
type ContextRequest = Scope & {
  question: string
  lang: Language
  groups: Group[]
  columns: string[]
  withMeaning: boolean
}
export type SendBody = {
  context: ContextRequest
  purpose: 'plan' | 'explain' | 'query'
  token: string
}
type Review = {
  payload: { question: string; columns: { id: string; type: string }[]; facts: SharedFact[] }
  blocked: boolean
  warnings: string[]
  replacement?: string | null
  prompt: string
  token: string
}
type Props = Scope & {
  data: Dataset
  question: string
  onQuestion: (value: string) => void
  purpose: SendBody['purpose']
  onCancel: () => void
  onSend: (request: SendBody) => void
  busy: boolean
}

function warning(code: string, t: T) {
  const hints: Record<string, [string, string]> = {
    withheldGroups: [
      'Разбивка скрыта из-за малых групп или неполного списка.',
      'Breakdown withheld for small groups or an incomplete list.',
    ],
    answerSubset: [
      'Чтобы добавить итог, выбери все поля расчёта.',
      'Select all fields in the calculation to share its summary.',
    ],
    headers: [
      'В вопросе есть названия столбцов. Замени их нейтральными метками или переформулируй вопрос.',
      'The question contains column names. Replace them with neutral aliases or rephrase the question.',
    ],
    sensitive: [
      'Проверь вопрос. Удали числа, названия файлов и проектов, пути, личные данные или секреты. Оставь только метки выбранных полей.',
      'Review the question. Remove numbers, project or file names, paths, personal data and secrets. Keep only selected field aliases.',
    ],
    cells: [
      'В вопросе или описании есть совпадение со значением из таблицы. Переформулируй текст или выбери «Только метки и типы».',
      'A word or phrase matches a table value. Rephrase it or select Aliases and types only.',
    ],
    unsafeMeaning: [
      'Часть описаний скрыта из-за возможных личных сведений, заголовков или чисел.',
      'Parts of descriptions have been omitted due to possible personal data, headers or numbers.',
    ],
    tooLong: [
      'Сократи описания или выбери меньше столбцов.',
      'Shorten the descriptions or select fewer columns.',
    ],
    small: [
      'Скрыты малые группы и связанные с ними итоги, по которым можно восстановить число записей от 1 до 4.',
      'Small groups and related totals that might reveal a count of 1–4 have been withheld.',
    ],
    withheldStats: [
      'Часть статистики скрыта. Проверяются размер выборки, число разных значений и чувствительность поля.',
      'Some statistics are withheld based on sample size, number of distinct values and field sensitivity.',
    ],
    truncated: [
      'В сводке первые 100 показателей. Чтобы изменить состав, выбери меньше столбцов.',
      'The summary includes the first 100 metrics. Select fewer fields to change the selection.',
    ],
    noCounts: [
      'Пока нет завершённого сравнения групп по выбранным столбцам. Его можно запустить в исследовании.',
      'No completed counts for the selected fields yet. Run a group comparison in the study.',
    ],
    noComparison: [
      'Нет сохранённых изменений или результата проверки пробелов.',
      'No saved changes or whitespace preview yet.',
    ],
    noAudit: [
      'Нет готового аудита с этими настройками. Показатели качества и статистика останутся вне запроса.',
      'There is no matching completed audit. Quality metrics and statistics will be omitted.',
    ],
    noDuplicatesCheck: [
      'В этом аудите совпадения не проверялись.',
      'This audit did not check duplicates.',
    ],
    subset: [
      'Проверка совпадений относится ко всей таблице. Для этой сводки выбери все столбцы.',
      'The duplicate check covers the entire table. Select all columns to include it.',
    ],
    unmatched: [
      'Нет двух аудитов с одинаковыми правилами. Доступны только изменения самой таблицы.',
      'There are no two matching audits. Only table changes are available.',
    ],
  }
  const pair = hints[code]
  return pair
    ? t(...pair)
    : t('Часть сведений скрыта. Проверь текст.', 'Some details are hidden. Review the text.')
}

function initialGroups(purpose: Props['purpose'], section: string): Group[] {
  if (purpose === 'plan' || purpose === 'query') return []
  if (section === 'analysis') return ['answer']
  if (section === 'quality' || section === 'finding') return ['missing', 'duplicates', 'quality']
  if (section === 'preparation' || section === 'comparison') return ['comparison']
  if (section === 'study') return ['counts']
  return []
}

function toggle<T>(items: T[], value: T) {
  return items.includes(value) ? items.filter((v) => v !== value) : [...items, value]
}

export function ContextForm({
  data,
  question,
  onQuestion,
  purpose,
  taskId,
  section,
  columnId,
  findingId,
  auditId,
  beforeId,
  afterId,
  onCancel,
  onSend,
  busy,
}: Props) {
  const { t, state } = useDail()
  const { base, path, value, error, refresh } = useEntries(data)
  const [meaning, setMeaning] = useState(false)
  const [groups, setGroups] = useState<Group[]>(() =>
    initialGroups(purpose, section === 'study' && auditId ? 'quality' : section),
  )
  const all = data.columns.map((_, i) => 'c' + i)
  const [columns, select] = useState<string[]>(() =>
    columnId && all.includes(columnId) ? [columnId] : all,
  )
  const [preview, setPreview] = useState<{ key: string; body: Review }>()
  const [pending, check] = useState(false)
  const [failure, setFailure] = useState<Issue>()
  const outcome = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function changed(e: Event) {
      if ((e as CustomEvent).detail === path) {
        setPreview(undefined)
        refresh()
      }
    }
    window.addEventListener('dail-dictionary-updated', changed)
    return () => window.removeEventListener('dail-dictionary-updated', changed)
  }, [path, refresh])
  const context: ContextRequest = {
    question,
    lang: state.lang,
    taskId,
    section,
    columnId,
    findingId,
    auditId,
    beforeId,
    afterId,
    groups,
    columns: all.filter((id) => columns.includes(id)),
    withMeaning: meaning,
  }
  const request = { context, purpose }
  const key = JSON.stringify([base, request, value?.fields.map((f) => f.revision)])
  const result = preview?.key === key ? preview.body : undefined
  const allowed =
    value?.fields.filter((f) => f.card.share && !f.sensitive && columns.includes(f.columnId)) ?? []
  async function review() {
    check(true)
    setFailure(undefined)
    setPreview(undefined)
    try {
      const body = await post<Review>(base + '/agent-preview', request)
      setPreview({ key, body })
    } catch (e) {
      setFailure(problem(e))
    } finally {
      check(false)
      requestAnimationFrame(() => outcome.current?.focus())
    }
  }
  const lock = busy || pending
  const send = () => {
    if (!result || lock || result.blocked || !result.token) return
    setPreview(undefined)
    onSend({ ...request, token: result.token })
  }
  return (
    <section className="dict-review dict-stack">
      <h3>{t('Что увидит помощник', 'What the assistant will see')}</h3>
      <p className="dict-note">
        {purpose === 'query'
          ? t('Задача · подобрать расчёт', 'Task · suggest a calculation')
          : purpose === 'plan'
            ? t('Задача · предложить план', 'Task · propose a plan')
            : t('Задача · объяснить результаты', 'Task · explain the results')}{' '}
        · {state.lang.toUpperCase()}
      </p>
      <label>
        {t('Вопрос для отправки', 'Question to send')}
        <textarea
          rows={3}
          value={question}
          maxLength={2000}
          disabled={lock}
          onChange={(e) => onQuestion(e.target.value)}
        />
      </label>
      <p className="dict-caution">
        {t(
          'Вопрос тоже отправляется. Удали имена, значения из таблицы, названия, номера и секреты. Проверка текста может что-то пропустить.',
          'The question is shared too. Remove names, table values, numbers and secrets. Text screening can miss sensitive information.',
        )}
      </p>
      <label>
        {t('Передача сведений о полях', 'Field information')}
        <select
          value={meaning ? 'meaning' : 'minimal'}
          disabled={lock}
          onChange={(e) => setMeaning(e.target.value === 'meaning')}
        >
          <option value="minimal">{t('Только метки и типы', 'Aliases and types only')}</option>
          <option value="meaning">
            {t('С описаниями из словаря', 'Include dictionary descriptions')}
          </option>
        </select>
      </label>
      <p className="dict-note">
        {t(
          'Вместо названий столбцов ИИ получит метки, например column_01.',
          'AI receives aliases such as column_01 instead of column names.',
        )}
        {meaning &&
          ' ' +
            (allowed.length
              ? t('Описаний разрешено в словаре', 'Descriptions allowed in the dictionary') +
                ' · ' +
                allowed.length
              : t(
                  'Разреши передачу описаний в словаре данных, если они нужны.',
                  'Allow descriptions in the data dictionary to include them.',
                ))}
      </p>
      {error ? (
        <Notice error={error} retry={refresh} />
      ) : !value ? (
        <Loading />
      ) : (
        <details className="dict-fields">
          <summary>
            {t('Столбцы', 'Columns')} · {columns.length} / {all.length}
          </summary>
          <div className="dict-line">
            <button type="button" className="link" disabled={lock} onClick={() => select(all)}>
              {t('Выбрать все поля', 'Select all fields')}
            </button>
            <button type="button" className="link" disabled={lock} onClick={() => select([])}>
              {t('Снять выбор', 'Clear selection')}
            </button>
          </div>
          <div className="dict-options">
            {value.fields.map((f) => (
              <label key={f.columnId} className="dict-check">
                <input
                  type="checkbox"
                  checked={columns.includes(f.columnId)}
                  disabled={lock}
                  onChange={() => select(toggle(columns, f.columnId))}
                />
                <span>
                  {f.name} <code>→ {f.alias}</code> · {label(f.type, t)}
                  {meaning && allowed.includes(f) ? t(' · с описанием', ' · with meaning') : ''}
                </span>
              </label>
            ))}
          </div>
        </details>
      )}
      {!columns.length && (
        <p role="status">{t('Выбери хотя бы один столбец.', 'Select at least one column.')}</p>
      )}
      <fieldset>
        <legend>{t('Добавить к вопросу', 'Include with the question')}</legend>
        {(Object.keys(groupLabels) as Group[])
          .filter((k) =>
            section === 'analysis'
              ? k === 'size' || (k === 'answer' && purpose === 'explain')
              : k !== 'answer',
          )
          .map((k) => (
            <label key={k} className="dict-check">
              <input
                type="checkbox"
                checked={groups.includes(k)}
                onChange={() => setGroups(toggle(groups, k))}
                disabled={lock}
              />
              {t(groupLabels[k][0], groupLabels[k][1])}
            </label>
          ))}
      </fieldset>
      {groups.includes('statistics') && (
        <p className="dict-note">
          {t(
            'Среднее, медиана, стандартное отклонение, квартили и межквартильный размах. Крайние значения скрыты.',
            'Mean, median, standard deviation, quartiles and interquartile range. Endpoints are withheld.',
          )}
        </p>
      )}
      <p className="dict-note">
        {t(
          'Строки CSV, заголовки, названия категорий, номера записей и комментарии остаются на компьютере. Сводки не гарантируют полной анонимности.',
          'CSV records, headers, category names, row numbers and comments stay on this computer. Summaries cannot guarantee anonymity.',
        )}
      </p>
      <div ref={outcome} tabIndex={-1} className="dict-stack">
        {failure && <Notice error={failure} />}
        {result?.warnings.map((code) => (
          <p key={code} role="status" className="dict-caution">
            {warning(code, t)}
          </p>
        ))}
        {result?.replacement && (
          <div>
            <p className="dict-note">{result.replacement}</p>
            <button
              type="button"
              disabled={lock}
              className="link"
              onClick={() => onQuestion(result.replacement!)}
            >
              {t('Заменить названия метками', 'Replace names with aliases')}
            </button>
          </div>
        )}
        {result && !result.blocked && (
          <>
            <strong>{t('Ожидается подтверждение отправки', 'Awaiting your confirmation')}</strong>
            <p>{result.payload.question}</p>
            <p className="dict-note">
              {t('Столбцов', 'Columns')} · {result.payload.columns.length}
              {' · '}
              {t('Показателей', 'Metrics')} · {result.payload.facts.length}
            </p>
            {section === 'analysis' &&
              purpose === 'explain' &&
              !result.payload.facts.some((f) => f.metric.startsWith('answer_')) && (
                <p className="dict-caution">
                  {t(
                    'Числа этого расчёта не выбраны или скрыты. ИИ не сможет объяснить конкретный результат.',
                    'The calculation is omitted or hidden. AI cannot explain this specific result.',
                  )}
                </p>
              )}
            {!!result.payload.facts.length && (
              <details>
                <summary>{t('Показатели с локальными названиями', 'Metrics with local names')}</summary>
                <ul>
                  {result.payload.facts.map((f) => (
                    <li key={f.id}>{factText(f, data, t)}</li>
                  ))}
                </ul>
              </details>
            )}
            <details>
              <summary>{t('Точный текст запроса', 'Exact request text')}</summary>
              <pre tabIndex={0}>{result.prompt}</pre>
            </details>
            <p className="dict-caution">
              {t(
                'После подтверждения вопрос и выбранные сведения получит Codex. Будет использован лимит подписки.',
                'On confirmation, Codex receives the question and selected information. This uses your plan allowance.',
              )}
            </p>
          </>
        )}
      </div>
      <div className="dict-line">
        {result && !result.blocked ? (
          <button className="primary" type="button" disabled={lock || !result.token} onClick={send}>
            {t('Отправить в Codex', 'Send to Codex')}
          </button>
        ) : (
          <button
            className="outline"
            type="button"
            disabled={lock || !question.trim() || !columns.length || !value}
            onClick={() => void review()}
          >
            {pending
              ? t('Проверяю на компьютере…', 'Checking locally…')
              : t('Показать запрос', 'Preview request')}
          </button>
        )}
        <button className="link" type="button" disabled={busy} onClick={onCancel}>
          {t('Отменить отправку', 'Cancel sending')}
        </button>
      </div>
    </section>
  )
}
