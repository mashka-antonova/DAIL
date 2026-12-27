import { useState, type ReactNode } from 'react'
import { useDail } from '../ui.tsx'
import type { T } from '../core/demo.ts'
import type { PanelProps, Policy, Rule, SettingsData } from './types.ts'
import { label } from './words.ts'
import './panels.css'

type Config = Pick<PanelProps, 'settings' | 'change' | 'data'>
type Topic = 'missing' | 'formats' | 'duplicates' | 'anomalies' | 'rules'

function Check({
  value,
  children,
  toggle,
  disabled = false,
}: {
  value: boolean
  children: ReactNode
  toggle: (v: boolean) => void
  disabled?: boolean
}) {
  return (
    <label className="qp-check">
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => toggle(e.currentTarget.checked)}
        disabled={disabled}
      />
      {children}
    </label>
  )
}
function toggle<T>(values: T[], v: T) {
  return values.includes(v) ? values.filter((s) => s !== v) : [...values, v]
}

function Lines({
  name,
  values,
  change,
}: {
  name: string
  values: string[]
  change: (v: string[]) => void
}) {
  const [typing, setTyping] = useState<string>()
  function edit(value: string) {
    change([...new Set(value.split('\n').filter((item) => item.trim()))])
  }
  return (
    <label>
      {name}
      <textarea
        rows={4}
        value={typing ?? values.join('\n')}
        onChange={(e) => {
          setTyping(e.target.value)
          edit(e.target.value)
        }}
        onBlur={() => setTyping(undefined)}
      />
    </label>
  )
}

function PolicyEditor({ missing, data, settings: s, change }: Config & { missing: boolean }) {
  const { t } = useDail()
  const [target, setTarget] = useState('')
  const specific = target !== ''
  const override = s.overrides[target]
  const policy = override ?? s.global
  const set = (part: Partial<Policy>) => {
    const full = { ...policy, ...part }
    if (specific) change({ ...s, overrides: { ...s.overrides, [target]: full } })
    else change({ ...s, global: full })
  }
  const reset = () => {
    const overrides = { ...s.overrides }
    delete overrides[target]
    change({ ...s, overrides })
  }
  return (
    <div className="qp-stack">
      <div className="qp-toolbar">
        <label>
          {t('Область действия', 'Scope')}
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">{t('Вся таблица', 'Whole table')}</option>
            {data.columns.map((name, i) => (
              <option key={i} value={i}>
                {name}
                {s.overrides[i] ? ' · ' + t('свои настройки', 'custom') : ''}
              </option>
            ))}
          </select>
        </label>
        {override && (
          <button type="button" className="link" onClick={reset}>
            {t('Вернуть настройки таблицы', 'Use table defaults')}
          </button>
        )}
      </div>
      {specific ? (
        <p className="caption">
          {t(
            'Отдельные настройки столбца сохраняют свой словарь, формат и роль. Возврат к настройкам таблицы сбросит все три.',
            'Custom columns keep their own dictionary, region and role. Returning to table defaults resets all three.',
          )}
        </p>
      ) : (
        !!Object.keys(s.overrides).length && (
          <p className="caption">
            {t(
              'Отдельные настройки имеют приоритет для столбцов',
              'Columns with overrides take precedence',
            )}{' '}
            ·{' '}
            {Object.keys(s.overrides)
              .map((k) => data.columns[Number(k)])
              .join(', ')}
          </p>
        )
      )}
      {missing ? (
        <div className="qp-stack" key={target}>
          <strong>{t('Что учитывать как пропуск', 'Count as missing')}</strong>
          <div className="qp-checks">
            {(['empty', 'space', 'token', 'service'] as const).map((kind, i) => (
              <Check
                key={kind}
                value={policy.include.includes(kind)}
                toggle={() => set({ include: toggle(policy.include, kind) })}
              >
                {
                  [
                    t('Пустые ячейки', 'Empty cells'),
                    t('Только пробелы', 'Whitespace only'),
                    t('Словарь обозначений', 'Missing markers'),
                    t('Служебные значения', 'Special values'),
                  ][i]
                }
              </Check>
            ))}
          </div>
          <div className="qp-fields">
            <Lines
              name={t('Словарь обозначений', 'Missing markers')}
              values={policy.tokens}
              change={(tokens) => set({ tokens })}
            />
            <Lines
              name={t('Возможные служебные значения', 'Potential special values')}
              values={policy.services}
              change={(services) => set({ services })}
            />
          </div>
          <Check value={policy.caseSensitive} toggle={(caseSensitive) => set({ caseSensitive })}>
            {t('Учитывать регистр букв', 'Match case')}
          </Check>
          <p className="caption">
            {t(
              'По одному значению на строку. Удали строку, чтобы исключить обозначение. DAIL подсчитает все категории отдельно. Галочки определяют, какие из них войдут в долю пропусков.',
              'Enter one value per line. Delete a line to exclude a marker. Each category is counted separately. Selected categories contribute to the missing rate.',
            )}
          </p>
        </div>
      ) : (
        <>
          <div className="qp-fields">
            <label>
              {t('Региональный формат данных', 'Data region')}
              <select
                value={policy.region}
                onChange={(e) => set({ region: e.target.value as Policy['region'] })}
              >
                <option value="auto">
                  {t('Авто · показать неоднозначные', 'Auto · flag ambiguous values')}
                </option>
                <option value="ru">
                  {t('Россия · 1 234,56 · ДД/ММ/ГГГГ', 'Russia · 1 234,56 · DD/MM/YYYY')}
                </option>
                <option value="eu">
                  {t('Европа · 1.234,56 · ДД/ММ/ГГГГ', 'Europe · 1.234,56 · DD/MM/YYYY')}
                </option>
                <option value="us">
                  {t('США · 1,234.56 · ММ/ДД/ГГГГ', 'USA · 1,234.56 · MM/DD/YYYY')}
                </option>
              </select>
            </label>
            {specific && (
              <label>
                {t('Смысловая роль', 'Semantic role')}
                <select
                  value={policy.role}
                  onChange={(e) => set({ role: e.target.value as Policy['role'] })}
                >
                  <option value="auto">{t('Определить автоматически', 'Infer automatically')}</option>
                  {['id', 'number', 'category', 'text', 'date'].map((id) => (
                    <option key={id} value={id}>
                      {label(id, t)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {t('Стиль заголовков всей таблицы', 'Naming style for all columns')}
              <select
                value={s.style}
                onChange={(e) => change({ ...s, style: e.target.value as SettingsData['style'] })}
              >
                {['snake_case', 'camelCase', 'PascalCase'].map((style) => (
                  <option key={style}>{style}</option>
                ))}
              </select>
            </label>
          </div>
          <p className="caption">
            {t(
              'Регион определяет, как читать спорные даты и числа. Например, в России 01/02 — 1 февраля, а в США — 2 января. Язык интерфейса и исходные значения сохранятся.',
              'The region resolves ambiguous dates and numbers. For example, 01/02 means 1 February in Russia and 2 January in the US. Display language and original values stay unchanged.',
            )}
          </p>
        </>
      )}
    </div>
  )
}

function Thresholds({ settings: s, change }: Config) {
  const { t } = useDail()
  const names = {
    rare: t('Редкая категория, меньше %', 'Rare category, below %'),
    dominant: t('Преобладающая, больше %', 'Dominant category, above %'),
    missing: t('Много пропусков, больше %', 'High missing rate, above %'),
    iqr: t('Коэффициент IQR', 'IQR multiplier'),
    short: t('Короче, символов', 'Shorter than, characters'),
    long: t('Длиннее, символов', 'Longer than, characters'),
  }
  return (
    <div className="qp-stack">
      <div className="qp-fields">
        {(Object.keys(names) as (keyof typeof names)[]).map((k) => (
          <label key={k}>
            {names[k]}
            <input
              type="number"
              min={0}
              step={k === 'short' || k === 'long' ? 1 : 'any'}
              max={
                ['rare', 'dominant', 'missing'].includes(k) ? 100 : k === 'iqr' ? 1000000 : 104857600
              }
              value={s.thresholds[k]}
              onChange={(e) => {
                const v = e.target.valueAsNumber
                change({ ...s, thresholds: { ...s.thresholds, [k]: Number.isFinite(v) ? v : 0 } })
              }}
            />
          </label>
        ))}
      </div>
      {s.thresholds.short > s.thresholds.long && (
        <p role="alert">
          {t('Нижняя граница длины больше верхней.', 'The lower length limit exceeds the upper limit.')}
        </p>
      )}
      <p className="caption">
        {t(
          'Доля категории считается среди заполненных значений, доля пропусков — среди всех записей. Эти границы помогают выбрать, что изучить. Выход за них сам по себе не доказывает ошибку.',
          'Category rates use filled cells. Missing rates use all records. Thresholds help prioritize review. Crossing a threshold alone does not establish an error.',
        )}
      </p>
    </div>
  )
}

export function normalizationLabels(t: T) {
  return {
    trim: t('Крайние пробелы', 'Outer spaces'),
    case: t('Регистр букв', 'Letter case'),
    spaces: t('Повторяющиеся пробелы', 'Repeated spaces'),
    unicode: t('Варианты Unicode', 'Unicode variants'),
    invisible: t('Невидимые символы', 'Invisible characters'),
    missing: t('Варианты пропусков', 'Missing variants'),
  }
}

function Comparisons({ data, settings: s, change }: Config) {
  const { t } = useDail()
  const forms = normalizationLabels(t)
  function update(changeSet: Partial<SettingsData>) {
    const next = { ...s, ...changeSet }
    for (const [key, yes] of [
      ['normalized', changeSet.normalize?.length],
      ['key', changeSet.keys?.length],
      ['conflict', changeSet.constant?.length],
    ] as const) {
      if (yes === undefined) continue
      if (!!yes !== next.steps.includes(key)) next.steps = toggle(next.steps, key)
    }
    change(next)
  }
  return (
    <div className="qp-stack">
      <p>
        {t(
          'Полные совпадения сравниваются по всем исходным значениям. Следующие проверки можно добавить в план.',
          'Exact matches use every original field. Add the following checks to the plan as needed.',
        )}
      </p>
      <Check
        value={s.steps.includes('normalized')}
        disabled={!s.normalize.length}
        toggle={() => change({ ...s, steps: toggle(s.steps, 'normalized') })}
      >
        <strong>
          {t('Сравнить все поля после нормализации', 'Compare all fields after normalization')}
        </strong>
      </Check>
      <p className="caption">
        {t(
          'Выбери различия, которые нужно игнорировать. Изменение набора включает проверку.',
          'Choose which differences to ignore. Editing these options enables this check.',
        )}
      </p>
      <div className="qp-checks">
        {(Object.keys(forms) as (keyof typeof forms)[]).map((k) => (
          <Check
            key={k}
            value={s.normalize.includes(k)}
            toggle={() => update({ normalize: toggle(s.normalize, k) })}
          >
            {forms[k]}
          </Check>
        ))}
      </div>
      <div className="qp-fields">
        {(['keys', 'constant'] as const).map((k) => (
          <fieldset key={k}>
            <legend>
              {k === 'keys'
                ? t('1. Ключ для проверки уникальности', '1. Key for uniqueness')
                : t('2. Что должно совпадать', '2. Fields that must agree')}
            </legend>
            <div className="qp-choices">
              {data.columns.map((name, i) => (
                <Check
                  key={i}
                  value={s[k].includes(i)}
                  disabled={k === 'constant' && (!s.keys.length || s.keys.includes(i))}
                  toggle={() => {
                    const cols = toggle(s[k], i)
                    update(
                      k === 'keys'
                        ? {
                            keys: cols,
                            constant: cols.length
                              ? s.constant.filter((index) => !cols.includes(index))
                              : [],
                          }
                        : { constant: cols },
                    )
                  }}
                >
                  {name}
                </Check>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
      <p className="caption">
        {t(
          'Первый список задаёт ключ из одного или нескольких полей. Например, для проверки даты рождения у одного клиента выбери номер клиента слева и дату рождения справа. Записи с неполным ключом учитываются отдельно.',
          'Choose one or more key fields on the left. To check for inconsistent dates of birth, choose customer ID on the left and date of birth on the right. Incomplete keys are counted separately.',
        )}
      </p>
    </div>
  )
}

export function describeRule(rule: Rule, t: T, n: (v: number) => string) {
  const { kind, values, low, high, expected, exclusive } = rule
  const parts = [kinds(t)[kind]]
  if (kind === 'allowed' && values?.length) parts.push(values.join(' · '))
  if (expected) parts.push(formatName(expected, t))
  if (low != null && high != null && (kind === 'range' || kind === 'length')) {
    parts.push([n(low), 'x', n(high)].join(exclusive ? ' < ' : ' ≤ '))
  } else if (low != null && kind !== 'max') parts.push((exclusive ? '> ' : '≥ ') + n(low))
  else if (high != null) parts.push((exclusive ? '< ' : '≤ ') + n(high))
  return parts.join(' ')
}
function kinds(t: T) {
  return {
    required: t('Обязательное поле', 'Required'),
    unique: t('Уникальность', 'Unique'),
    min: t('Минимум', 'Minimum'),
    max: t('Максимум', 'Maximum'),
    range: t('Диапазон', 'Range'),
    allowed: t('Допустимые категории', 'Allowed categories'),
    type: t('Тип данных', 'Data type'),
    format: t('Формат', 'Format'),
    length: t('Длина строки', 'Text length'),
  }
}
const availableTypes = [
  'integer',
  'decimal',
  'text',
  'boolean',
  'date',
  'time',
  'datetime',
  'percent',
  'money',
]
const formats = [
  'text',
  'boolean',
  '000123',
  '1234',
  '1234.56',
  '1234,56',
  '1 234,56',
  '1,234.56',
  '1.234,56',
  '1.25e-05',
  '(1234.56)',
  '1234%',
  '1234,56%',
  '1234₽',
  '$1234.56',
  '€1234',
  'YYYY-MM-DD',
  'DD.MM.YYYY',
  'DD-MM-YYYY',
  'DD/MM/YYYY',
  'MM/DD/YYYY',
  'YYYYMMDD',
  'DD Month YYYY',
  'HH:MM',
  'HH:MM:SS',
  'YYYY-MM-DD HH:MM:SS',
  'DD.MM.YYYY HH:MM:SS',
  'ISO 8601',
  'ISO 8601 TZ',
]
export function formatName(name: string, t: T) {
  const words: Record<string, string> = {
    'invalid date': t('Невозможная дата', 'Invalid date'),
    'invalid time': t('Невозможное время', 'Invalid time'),
    'invalid number': t('Некорректное число', 'Invalid number'),
    'DD Month YYYY': t('ДД Месяц ГГГГ', 'DD Month YYYY'),
  }
  return availableTypes.includes(name) ? label(name, t) : (words[name] ?? name)
}

function RuleEditor({ settings: s, change, data, run, draft, setDraft }: PanelProps) {
  const { t } = useDail()
  const options = kinds(t)
  const setRules = (rules: Rule[]) =>
    change({
      ...s,
      rules,
      steps: rules.length && !s.steps.includes('rules') ? [...s.steps, 'rules'] : s.steps,
    })
  const add = () =>
    setDraft({
      name: '',
      description: '',
      id: crypto.randomUUID().replaceAll('-', ''),
      column: 0,
      kind: 'required',
      exclusive: false,
      values: [],
      expected: '',
      severity: 'error',
      missing: 'fail',
      enabled: true,
    })
  if (!draft)
    return (
      <div className="qp-stack">
        {s.rules.length === 0 && (
          <p className="caption">
            {t(
              'Добавь условие для конкретного столбца. Например, цена должна быть больше нуля.',
              'Add a constraint for a column. For example, a price must be greater than zero.',
            )}
          </p>
        )}
        {s.rules.map((rule) => (
          <div key={rule.id} className="qp-row qp-rule">
            <Check
              value={rule.enabled}
              toggle={(enabled) =>
                setRules(s.rules.map((r) => (rule.id === r.id ? { ...r, enabled } : r)))
              }
            >
              <strong>{rule.name}</strong>
            </Check>
            <span>
              {data.columns[rule.column]} · {options[rule.kind]} · {label(rule.severity, t)}
            </span>
            <div>
              <button type="button" className="link" onClick={() => setDraft(rule)}>
                {t('Изменить', 'Edit')}
              </button>
              <button type="button" onClick={() => setRules(s.rules.filter((r) => r.id !== rule.id))}>
                {t('Удалить', 'Delete')}
              </button>
            </div>
          </div>
        ))}
        <div>
          <button type="button" className="outline" onClick={add}>
            ＋ {t('Добавить правило', 'Add rule')}
          </button>
        </div>
        <p className="caption">
          {t(
            'Изменения вступят в силу при следующем запуске. Чтобы вернуться к ним позже, сохрани план.',
            'Changes take effect on the next run. Save the plan to use them later.',
          )}
        </p>
      </div>
    )
  const { kind, column } = draft
  const length = kind === 'length'
  const numeric = length || kind === 'min' || kind === 'max' || kind === 'range'
  const update = (v: Partial<Rule>) => setDraft({ ...draft, ...v })
  const optionsFmt = [
    ...new Set([
      ...formats,
      ...(run?.profiles[column]?.formats.map((f) => f.name) ?? []).filter(
        (f) => !f.startsWith('invalid') && !f.includes('|'),
      ),
    ]),
  ]
  const invalid =
    numeric &&
    draft.low != null &&
    draft.high != null &&
    (draft.low > draft.high || (draft.exclusive && draft.low === draft.high))
  return (
    <form
      className="qp-stack qp-editor"
      onSubmit={(e) => {
        e.preventDefault()
        if (!draft.name.trim() || invalid || (kind === 'allowed' && !draft.values?.length)) return
        const saved = { ...draft, name: draft.name.trim() }
        setRules(
          s.rules.some((r) => r.id === saved.id)
            ? s.rules.map((r) => (r.id === saved.id ? saved : r))
            : [...s.rules, saved],
        )
        setDraft(undefined)
      }}
    >
      <div className="qp-fields">
        <label>
          {t('Название правила', 'Rule name')}
          <input
            required
            maxLength={200}
            value={draft.name}
            onChange={(e) => update({ name: e.target.value })}
          />
        </label>
        <label>
          {t('Столбец', 'Column')}
          <select
            aria-label={t('Столбец', 'Column')}
            value={column}
            onChange={(e) => update({ column: Number(e.target.value) })}
          >
            {data.columns.map((name, i) => (
              <option value={i} key={i}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('Условие', 'Constraint')}
          <select
            aria-label={t('Условие', 'Constraint')}
            value={kind}
            onChange={(e) => {
              const next = e.target.value as Rule['kind']
              update({
                kind: next,
                low: undefined,
                high: undefined,
                values: [],
                exclusive: false,
                expected: next === 'type' ? 'integer' : next === 'format' ? 'YYYY-MM-DD' : '',
                missing: next === 'required' ? 'fail' : 'ignore',
              })
            }}
          >
            {Object.entries(options).map(([v, name]) => (
              <option key={v} value={v}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('Важность', 'Severity')}
          <select
            aria-label={t('Важность', 'Severity')}
            value={draft.severity}
            onChange={(e) => update({ severity: e.target.value as Rule['severity'] })}
          >
            {['error', 'warning', 'observation'].map((key) => (
              <option key={key} value={key}>
                {label(key, t)}
              </option>
            ))}
          </select>
        </label>
        {kind !== 'required' && (
          <label>
            {t('При пропуске', 'If missing')}
            <select
              value={draft.missing}
              onChange={(e) => update({ missing: e.target.value as Rule['missing'] })}
            >
              <option value="ignore">{t('Пропустить запись', 'Skip record')}</option>
              <option value="fail">{t('Считать нарушением', 'Flag violation')}</option>
            </select>
          </label>
        )}
        {numeric &&
          (['low', 'high'] as const).map((field) =>
            kind === (field === 'low' ? 'max' : 'min') ? null : (
              <label key={field}>
                {field === 'low'
                  ? t('Нижняя граница', 'Lower bound')
                  : t('Верхняя граница', 'Upper bound')}
                <input
                  type="number"
                  step={length ? 1 : 'any'}
                  min={length ? 0 : undefined}
                  required={!length || draft[field === 'low' ? 'high' : 'low'] == null}
                  value={draft[field] ?? ''}
                  onChange={(e) =>
                    update({ [field]: e.target.value === '' ? undefined : e.target.valueAsNumber })
                  }
                />
              </label>
            ),
          )}
        {kind === 'allowed' && (
          <Lines
            name={t('Категории · по одной на строку', 'One category per line')}
            values={draft.values ?? []}
            change={(values) => update({ values })}
          />
        )}
        {(kind === 'type' || kind === 'format') && (
          <label>
            {t('Ожидаемое значение', 'Expected value')}
            <select value={draft.expected} onChange={(e) => update({ expected: e.target.value })}>
              {(kind === 'type' ? availableTypes : optionsFmt).map((key) => (
                <option value={key} key={key}>
                  {formatName(key, t)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {numeric && !length && (
        <Check value={!!draft.exclusive} toggle={(exclusive) => update({ exclusive })}>
          {t('Исключить границы из допустимых значений', 'Exclude bounds from allowed values')}
        </Check>
      )}
      {invalid && (
        <p role="alert">{t('Проверь границы диапазона.', 'Check the bounds of the range.')}</p>
      )}
      <label>
        {t('Описание правила', 'Rule description')}
        <textarea
          maxLength={2000}
          rows={2}
          value={draft.description}
          onChange={(e) => update({ description: e.target.value })}
        />
      </label>
      <Check value={draft.enabled} toggle={(enabled) => update({ enabled })}>
        {t('Включить в проверку', 'Enable rule')}
      </Check>
      <div className="actions">
        <button
          type="submit"
          className="primary"
          disabled={invalid || !draft.name.trim() || (kind === 'allowed' && !draft.values?.length)}
        >
          {t('Сохранить в плане', 'Save to plan')}
        </button>
        <button type="button" onClick={() => setDraft(undefined)}>
          {t('Отмена', 'Cancel')}
        </button>
      </div>
    </form>
  )
}

export function Options({
  topic,
  props,
  expanded = false,
}: {
  topic: Topic
  props: PanelProps
  expanded?: boolean
}) {
  const { t } = useDail()
  const titles = {
    missing: t('Словарь и правила пропусков', 'Dictionary and missing value settings'),
    formats: t('Регион, роли и названия столбцов', 'Region, roles and column names'),
    anomalies: t('Пороги и границы выбросов', 'Thresholds and outlier limits'),
    duplicates: t('Настроить сравнения и ключи', 'Configure comparisons and keys'),
    rules: t('Настроить правила', 'Manage rules'),
  }
  return (
    <details
      className="qp-options"
      open={expanded || (topic === 'rules' && props.draft) ? true : undefined}
    >
      <summary>{titles[topic]}</summary>
      <div className="qp-option-body">
        {topic === 'rules' ? (
          <RuleEditor {...props} />
        ) : topic === 'anomalies' ? (
          <Thresholds {...props} />
        ) : topic === 'duplicates' ? (
          <Comparisons {...props} />
        ) : (
          <PolicyEditor {...props} missing={topic === 'missing'} />
        )}
      </div>
    </details>
  )
}

export function Settings(props: PanelProps) {
  const { settings: s, change } = props
  const { t } = useDail()
  const available: Record<string, string> = {
    profile: t(
      'Профили столбцов, пропуски, форматы и аномалии',
      'Column profiles, missing values, formats and anomalies',
    ),
    exact: t('Полные совпадения', 'Exact matches'),
    normalized: t('Сравнение после нормализации', 'Normalized matching'),
    key: t('Повторяющиеся ключи', 'Repeated keys'),
    conflict: t('Противоречия при одном ключе', 'Conflicts by key'),
    rules: t('Пользовательские правила', 'Custom rules'),
  }
  function move(i: number, by: number) {
    const steps = [...s.steps]
    steps.splice(i + by, 0, ...steps.splice(i, 1))
    change({ ...s, steps })
  }
  return (
    <div className="qp qp-stack">
      <label>
        {t('Цель проверки', 'Audit objective')}
        <input
          value={s.question}
          maxLength={2000}
          onChange={(e) => change({ ...s, question: e.target.value })}
          placeholder={t(
            'Например, можно ли сравнить продажи по регионам?',
            'For example, can I compare sales across regions?',
          )}
        />
      </label>
      <div className="qp-stack">
        <strong>{t('Порядок проверок', 'Check order')}</strong>
        {[...s.steps, ...Object.keys(available).filter((k) => !s.steps.includes(k))].map((k, i) => {
          const index = s.steps.indexOf(k)
          const required = k === 'profile'
          const needed =
            k === 'normalized' && !s.normalize.length
              ? t('Выбери различия', 'Choose normalizations')
              : k === 'key' && !s.keys.length
                ? t('Выбери ключ', 'Choose a key')
                : k === 'conflict' && !s.constant.length
                  ? t('Выбери постоянные поля', 'Choose dependent fields')
                  : k === 'rules' && !s.rules.length
                    ? t('Добавь правило', 'Add a rule')
                    : ''
          return (
            <div className="qp-row qp-step" key={k}>
              <Check
                value={index >= 0}
                disabled={required || (!!needed && index < 0)}
                toggle={() => change({ ...s, steps: toggle(s.steps, k) })}
              >
                {available[k]}
              </Check>
              {needed && <span className="caption">{needed}</span>}
              {index >= 0 && !required && (
                <div>
                  <button
                    type="button"
                    disabled={index <= 1}
                    aria-label={available[k] + ' · ' + t('Выше', 'Move up')}
                    onClick={() => move(i, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    disabled={index >= s.steps.length - 1}
                    aria-label={available[k] + ' · ' + t('Ниже', 'Move down')}
                    onClick={() => move(i, 1)}
                  >
                    ↓
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>
      <p className="caption">
        {t(
          'Профиль строится первым. Дополнительные сравнения учитывают все записи и могут занять больше времени. Изменения касаются следующего запуска.',
          'Profiling comes first. Additional comparisons include every record and may take longer. Changes apply to the next run.',
        )}
      </p>
      {(['missing', 'formats', 'anomalies', 'duplicates', 'rules'] as const).map((topic) => (
        <Options key={topic} topic={topic} props={props} />
      ))}
    </div>
  )
}
