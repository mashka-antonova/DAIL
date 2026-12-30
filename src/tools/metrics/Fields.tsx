import type { Dataset, Overview } from '../../projects/api.ts'
import { tableLabels } from '../../projects/shared.tsx'
import { useDail } from '../../ui.tsx'
import { kinds, operations, type Kind, type Condition, type Spec } from './model.ts'

export function Source({
  project,
  data,
  choose,
  disabled = false,
}: {
  project: Overview
  data: Dataset
  choose: (id: string) => void
  disabled?: boolean
}) {
  const { t } = useDail()
  const label = tableLabels(project.datasets)
  return (
    <label className="tool-field">
      {t('Таблица показателя', 'Metric table')}
      <select value={data.id} disabled={disabled} onChange={(e) => choose(e.target.value)}>
        {project.datasets.map((d) => (
          <option key={d.id} value={d.id}>
            {label(d)} · {d.version}
          </option>
        ))}
      </select>
    </label>
  )
}

export function specFor(kind: Kind, previous?: Spec): Spec {
  const { filters = [], groupBy, columnId = 'c0' } = previous ?? {}
  return {
    kind,
    filters,
    groupBy,
    subtract: [],
    columnId: kind === 'count' ? undefined : columnId,
    denominatorId: kind === 'ratio' ? (columnId === 'c0' ? 'c1' : 'c0') : undefined,
    match: kind === 'share' ? '' : undefined,
  }
}

type Props = { data: Dataset; spec: Spec; change: (s: Spec) => void }

export function Fields({ data, spec, change }: Props) {
  const { t } = useDail()
  const { kind, columnId, subtract, filters } = spec
  const columns = data.columns.map((name, i) => (
    <option key={i} value={'c' + i}>
      {i + 1}. {name || '—'}
    </option>
  ))
  const update = (patch: Partial<Spec>) => change({ ...spec, ...patch })
  const filter = (index: number, patch: Partial<Condition>) =>
    update({ filters: filters.map((f, i) => (i === index ? { ...f, ...patch } : f)) })
  const remove = t('Убрать', 'Remove')
  return (
    <>
      <div className="tool-fields">
        <label>
          {t('Как считать', 'Calculation')}
          <select value={kind} onChange={(e) => change(specFor(e.target.value as Kind, spec))}>
            {Object.entries(kinds(t)).map(([k, v]) => (
              <option value={k} key={k} disabled={k === 'ratio' && columns.length < 2}>
                {v}
              </option>
            ))}
          </select>
        </label>
        {kind !== 'count' && (
          <label>
            {kind === 'ratio' ? t('Числитель', 'Numerator') : t('Столбец показателя', 'Metric column')}
            <select
              value={columnId}
              onChange={(e) =>
                update({
                  columnId: e.target.value,
                  denominatorId:
                    e.target.value === spec.denominatorId ? spec.columnId : spec.denominatorId,
                  subtract: subtract.filter((id) => id !== e.target.value),
                })
              }
            >
              {columns}
            </select>
          </label>
        )}
        {kind === 'ratio' && (
          <label>
            {t('Знаменатель', 'Denominator')}
            <select
              value={spec.denominatorId}
              onChange={(e) => update({ denominatorId: e.target.value })}
            >
              {columns.filter((_, i) => columnId !== 'c' + i)}
            </select>
          </label>
        )}
        {kind === 'share' && (
          <label>
            {t('Какое значение считать', 'Value to count')}
            <input
              required
              maxLength={256}
              placeholder={t('Например, Оплачен', 'For example, Paid')}
              value={spec.match}
              onChange={(e) => update({ match: e.target.value })}
            />
          </label>
        )}
        <label>
          {t('Сравнить группы по', 'Compare groups by')}
          <select
            value={spec.groupBy ?? ''}
            onChange={(e) => update({ groupBy: e.target.value || undefined })}
          >
            <option value="">{t('Без группировки', 'No breakdown')}</option>
            {columns}
          </select>
        </label>
      </div>
      {(kind === 'sum' || kind === 'avg') && data.columns.length > 1 && (
        <div className="tool-actions">
          {subtract.map((id) => (
            <button
              type="button"
              className="outline"
              key={id}
              onClick={() => update({ subtract: subtract.filter((x) => x !== id) })}
            >
              {t('Вычесть', 'Subtract')} «{data.columns[Number(id.slice(1))]}» ×
            </button>
          ))}
          {subtract.length < Math.min(4, columns.length - 1) && (
            <label className="metric-deduct">
              <select
                aria-label={t('Вычесть из каждой строки', 'Subtract from each row')}
                value=""
                onChange={(e) => update({ subtract: [...subtract, e.target.value] })}
              >
                <option value="" disabled>
                  {t('− Вычесть из каждой строки…', '− Subtract from each row…')}
                </option>
                {columns.filter((_, i) => columnId !== 'c' + i && !subtract.includes('c' + i))}
              </select>
            </label>
          )}
        </div>
      )}
      {filters.map((f, i) => (
        <div className="metric-filter" key={i}>
          <label>
            {t('Условие', 'Condition')} {i + 1}
            <select value={f.columnId} onChange={(e) => filter(i, { columnId: e.target.value })}>
              {columns}
            </select>
          </label>
          <label>
            {t('Сравнение', 'Operator')}
            <select value={f.op} onChange={(e) => filter(i, { op: e.target.value as Condition['op'] })}>
              {Object.entries(operations).map(([v, label]) => (
                <option value={v} key={v}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            {['eq', 'ne'].includes(f.op) ? t('Точный текст', 'Exact text') : t('Число', 'Number')}
            <input
              required={!['eq', 'ne'].includes(f.op)}
              maxLength={256}
              value={f.value}
              onChange={(e) => filter(i, { value: e.target.value })}
            />
          </label>
          <button
            type="button"
            className="link"
            onClick={() => update({ filters: filters.filter((_, index) => index !== i) })}
          >
            {remove}
          </button>
        </div>
      ))}
      {filters.length < 4 && (
        <div className="tool-actions">
          <button
            type="button"
            className="link"
            onClick={() => update({ filters: [...filters, { columnId: 'c0', op: 'eq', value: '' }] })}
          >
            ＋ {t('Добавить условие', 'Add condition')}
          </button>
          {filters.length > 0 && (
            <span className="caption">
              {t('Должны выполняться все условия.', 'All conditions must hold.')}
            </span>
          )}
        </div>
      )}
    </>
  )
}
