import { useState } from 'react'
import { useDail } from '../ui.tsx'
import type { Dataset } from '../projects/api.ts'
import { metricLabel, metrics, operators, opLabel, periods, periodLabel, type Spec } from './types.ts'
import type { Field } from '../assistant/Context.tsx'
import type { T } from '../core/demo.ts'

export function fieldName(data: Dataset, id: string | null) {
  return id ? data.columns[Number(id.slice(1))] : ''
}

export function describe(data: Dataset, spec: Spec, t: T) {
  const name = (key: string | null) => fieldName(data, key)
  return [
    metricLabel(spec.metric, t),
    name(spec.measure),
    spec.group &&
      (spec.period === 'none' ? t('по полю ', 'by ') : periodLabel(spec.period, t) + ' · ') +
        name(spec.group),
    ...spec.filters.map((f) =>
      f.column === spec.measure && f.op === 'filled'
        ? t('без пропусков', 'non-empty values only')
        : [name(f.column), opLabel(f.op, t), f.value].filter(Boolean).join(' '),
    ),
  ]
    .filter(Boolean)
    .join(' · ')
}

export function starters(fields: Field[], t: T) {
  const safe = fields.filter((f) => !f.sensitive && f.name.length < 60 && !/[«»]/.test(f.name))
  const kind = (f: Field) => (f.card.semantic === 'unknown' ? f.suggestion : f.card.semantic)
  const get = (kinds: string[]) => safe.find((f) => kinds.includes(kind(f)))
  const metric = get(['monetary_amount']) ?? get(['numeric', 'quantity', 'percentage'])
  const group = get(['category', 'geography', 'boolean']) ?? get(['text'])
  const day = get(['date', 'datetime'])
  const distinct = get(['identifier']) ?? group
  const out: string[] = []
  if (metric && group)
    out.push(
      t(
        'Сумма «' + metric.name + '» по «' + group.name + '»',
        'Sum of «' + metric.name + '» by «' + group.name + '»',
      ),
    )
  if (metric && day)
    out.push(t('Сумма «' + metric.name + '» по месяцам', 'Sum of «' + metric.name + '» by month'))
  if (group)
    out.push(t('Число записей по «' + group.name + '»', 'Record count by «' + group.name + '»'))
  if (metric) out.push(t('Среднее «' + metric.name + '»', 'Average of «' + metric.name + '»'))
  if (distinct)
    out.push(
      t('Уникальные значения «' + distinct.name + '»', 'Unique values of «' + distinct.name + '»'),
    )
  if (!out.length) out.push(t('Сколько строк?', 'How many rows?'))
  return out.slice(0, 4)
}

const needsValue = (op: Spec['filters'][number]['op']) => op !== 'empty' && op !== 'filled'

export function Builder({
  data,
  spec,
  change,
  reason,
  run,
  cancel,
  busy,
}: {
  data: Dataset
  spec: Spec
  change: (s: Spec) => void
  reason?: string | null
  run: () => void
  cancel: () => void
  busy: boolean
}) {
  const { t } = useDail()
  const [confirmed, confirm] = useState(false)
  const labels: Record<string, string> = {
    metric: t(
      'Что считать? Например, число строк или сумму продаж.',
      'What should be calculated? For example, count records or add up sales.',
    ),
    measure: t('По какому столбцу посчитать результат?', 'Which field should be measured?'),
    group: t('По какому полю сравнить группы?', 'Which field should be used for groups?'),
    date: t('Укажи поле с датой и нужный период.', 'Select a date field and a period.'),
    filter: t(
      'Уточни условие отбора. Все указанные условия действуют одновременно.',
      'Check the filters. All conditions must match.',
    ),
    ambiguous: t(
      'Вопрос можно понять по-разному. Проверь параметры перед расчётом.',
      'There are several interpretations. Review the calculation.',
    ),
    unsupported: t(
      'Уточни вопрос, выбери расчёт вручную или попроси ИИ предложить вариант.',
      'Choose a calculation, rephrase the question or ask AI for a suggestion.',
    ),
  }
  const options = data.columns.map((name, i) => (
    <option key={i} value={'c' + i}>
      {name}
    </option>
  ))
  const patch = (p: Partial<Spec>) => change({ ...spec, ...p })
  const update = (i: number, values: Partial<Spec['filters'][number]>) =>
    patch({ filters: spec.filters.map((f, j) => (i === j ? { ...f, ...values } : f)) })
  const rows = spec.metric === 'rows'
  const measure = !rows && spec.metric !== 'count'
  const blocked =
    busy ||
    (!!reason && !confirmed) ||
    (measure && !spec.measure) ||
    (!spec.group && spec.period !== 'none') ||
    !Number.isInteger(spec.limit) ||
    spec.limit < 1 ||
    spec.limit > 100 ||
    spec.filters.some((f) => !f.column || (needsValue(f.op) && f.value === ''))
  return (
    <section className="qa-builder">
      <h2>{t('Параметры расчёта', 'Calculation settings')}</h2>
      {reason && labels[reason] && (
        <p role="status" className="qa-note">
          {labels[reason]}
        </p>
      )}
      <div className="qa-params">
        <label>
          {t('Что посчитать', 'Calculation')}
          <select
            value={spec.metric}
            onChange={(e) => {
              const metric = e.target.value as Spec['metric']
              patch({
                metric,
                measure: ['count', 'rows'].includes(metric) ? null : spec.measure,
                ...(metric === 'rows' ? { group: null, period: 'none' } : {}),
              })
            }}
          >
            {metrics.map((m) => (
              <option key={m} value={m}>
                {metricLabel(m, t)}
              </option>
            ))}
          </select>
        </label>
        {measure && (
          <label>
            {t('По какому столбцу', 'Measure')}
            <select
              value={spec.measure ?? ''}
              onChange={(e) => patch({ measure: e.target.value || null })}
            >
              <option value="">{t('Выбери столбец', 'Choose a column')}</option>
              {options}
            </select>
          </label>
        )}
        {!rows && (
          <label>
            {t('Сгруппировать по', 'Group by')}
            <select
              value={spec.group ?? ''}
              onChange={(e) =>
                patch({ group: e.target.value || null, ...(!e.target.value ? { period: 'none' } : {}) })
              }
            >
              <option value="">{t('Без группировки', 'No grouping')}</option>
              {options}
            </select>
          </label>
        )}
        {!!spec.group && (
          <>
            <label>
              {t('Период для даты', 'Date interval')}
              <select
                value={spec.period}
                onChange={(e) =>
                  patch({
                    period: e.target.value as Spec['period'],
                    sort: e.target.value === 'none' ? 'desc' : 'key',
                    limit:
                      e.target.value !== 'none' && spec.period === 'none' && spec.limit === 10
                        ? 100
                        : spec.limit,
                  })
                }
              >
                {periods.map((k) => (
                  <option key={k} value={k}>
                    {periodLabel(k, t)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('Порядок групп', 'Order')}
              <select
                value={spec.sort}
                onChange={(e) => patch({ sort: e.target.value as Spec['sort'] })}
              >
                <option value="desc">{t('По убыванию', 'Highest first')}</option>
                <option value="asc">{t('По возрастанию', 'Lowest first')}</option>
                <option value="key">{t('По названию или дате', 'By label or date')}</option>
              </select>
            </label>
            <label>
              {t('Число групп (1–100)', 'Groups to show (1–100)')}
              <input
                type="number"
                min={1}
                max={100}
                value={spec.limit || ''}
                onChange={(e) => patch({ limit: Number(e.target.value) })}
              />
            </label>
          </>
        )}
      </div>
      {spec.filters.map((f, i) => (
        <div className="qa-filter" key={i}>
          <label>
            {i ? t('И поле', 'And field') : t('Если поле', 'Where field')}
            <select value={f.column} onChange={(e) => update(i, { column: e.target.value })}>
              <option value="">{t('Выбери столбец', 'Choose a column')}</option>
              {options}
            </select>
          </label>
          <label>
            {t('Условие', 'Condition')}
            <select
              value={f.op}
              onChange={(e) => update(i, { op: e.target.value as typeof f.op, value: '' })}
            >
              {operators.map((k) => (
                <option key={k} value={k}>
                  {opLabel(k, t)}
                </option>
              ))}
            </select>
          </label>
          {needsValue(f.op) && (
            <label>
              {t('Значение', 'Value')}
              <input
                value={f.value}
                maxLength={4096}
                placeholder={['before', 'after'].includes(f.op) ? '2026-01-31' : undefined}
                onChange={(e) => update(i, { value: e.target.value })}
              />
            </label>
          )}
          <button
            type="button"
            className="link"
            aria-label={t('Убрать условие', 'Remove filter') + ' ' + (i + 1)}
            onClick={() => patch({ filters: spec.filters.filter((_, j) => i !== j) })}
          >
            ×
          </button>
        </div>
      ))}
      {reason && (
        <label className="check">
          <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
          {t('Подтверждаю выбранный расчёт', 'I confirm these settings')} · {describe(data, spec, t)}
        </label>
      )}
      <div className="qa-actions">
        {spec.filters.length < 4 && (
          <button
            type="button"
            className="link"
            onClick={() => patch({ filters: [...spec.filters, { column: '', op: 'eq', value: '' }] })}
          >
            ＋ {t('Добавить условие', 'Add filter')}
          </button>
        )}
        <span className="qa-fill" />
        <button type="button" className="link" onClick={cancel} disabled={busy}>
          {t('Отмена', 'Cancel')}
        </button>
        <button type="button" className="primary" onClick={run} disabled={blocked}>
          {t('Выполнить расчёт', 'Run calculation')} →
        </button>
      </div>
    </section>
  )
}
