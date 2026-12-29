import { memo, useMemo, useLayoutEffect, useRef, useState } from 'react'
import { Icon, useDail } from '../ui.tsx'
import { numericColumns } from '../core/alignment.ts'
import { describe, number, type Issue, type ProjectFields } from './api.ts'
export { numericColumns }

// Old responses must not navigate away from a newer form, even when it
// happens to have exactly the same URL.
export function useCurrentScreen() {
  const { library } = useDail()
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  return () => mounted.current && location.hash.slice(1) === library.path
}

// Match the existing numbered table selector. Keep the actual CSV name
// untouched for downloads, saved data and all non-duplicate labels.
export function tableLabels(tables: { id: string; name: string }[]) {
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const { name } of tables) {
    if (seen.has(name)) repeated.add(name)
    seen.add(name)
  }
  const names = new Map(
    tables.map(({ id, name }, i) => [id, repeated.has(name) ? i + 1 + '. ' + name : name]),
  )
  return (table: { id: string; name: string }) => names.get(table.id) ?? table.name
}

export function Notice({ error, retry }: { error: Issue; retry?: () => void }) {
  const { t } = useDail()
  return (
    <div className="notice" role="alert">
      {describe(error, t)}
      {retry && (
        <button className="link" type="button" onClick={retry}>
          {t('Повторить', 'Retry')}
        </button>
      )}
    </div>
  )
}

export function Loading() {
  const { t } = useDail()
  return (
    <p className="caption" role="status">
      {t('Открываю…', 'Opening…')}
    </p>
  )
}

export function ProjectForm({
  value,
  onChange,
  disabled = false,
}: {
  value: ProjectFields
  onChange: (fields: ProjectFields) => void
  disabled?: boolean
}) {
  const { t } = useDail()
  return (
    <div className="project-fields">
      <label>
        {t('Название проекта', 'Project name')}
        <input
          required
          maxLength={120}
          disabled={disabled}
          value={value.name}
          placeholder={t('Например, продажи за год', 'For example, annual sales')}
          onChange={(e) => onChange({ ...value, name: e.target.value })}
        />
      </label>
      <label>
        {t('Описание', 'Description')}
        <textarea
          rows={3}
          maxLength={2000}
          disabled={disabled}
          value={value.description}
          placeholder={t(
            'Что хочешь изучить? Необязательно.',
            'What do you want to explore? Optional.',
          )}
          onChange={(e) => onChange({ ...value, description: e.target.value })}
        />
      </label>
    </div>
  )
}

export const Grid = memo(function Grid({
  columns,
  rows,
  offset = 0,
  label,
}: {
  columns: string[]
  rows: string[][]
  offset?: number
  label: string
}) {
  const { state, t } = useDail()
  const [visible, toggle] = useState(false)
  const numeric = useMemo(() => numericColumns(rows), [rows])
  const hasEmpty = useMemo(() => rows.some((row) => row.includes('')), [rows])
  return (
    <section className="raw-grid">
      <div className="grid-heading">
        <h3>{label}</h3>
        <label className="space-toggle">
          <input type="checkbox" checked={visible} onChange={(e) => toggle(e.target.checked)} />
          {t('Показать пробелы', 'Show spaces')}
        </label>
      </div>
      <div className="table-scroll" tabIndex={0} role="region" aria-label={label}>
        <table>
          <thead>
            <tr>
              <th scope="col">№</th>
              {columns.map((column, i) => (
                <th key={i} scope="col" data-number={numeric[i] || undefined}>
                  <div>{column}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={offset + i}>
                <th scope="row">{number(offset + i + 1, state.lang)}</th>
                {row.map((cell, j) => (
                  <td
                    key={j}
                    data-number={numeric[j] || undefined}
                    className={cell === '' ? 'empty' : ''}
                  >
                    <div>{cell === '' ? '∅' : visible ? cell.replaceAll(' ', '␣') : cell}</div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && (
          <p className="no-records">{t('Есть заголовки, записей нет.', 'Headers only. No records.')}</p>
        )}
      </div>
      {(visible || hasEmpty) && (
        <p className="caption">
          {hasEmpty && t('∅ — пустое поле.', '∅ marks an empty field.')}{' '}
          {visible && t('␣ — один пробел.', '␣ marks one space.')}
        </p>
      )}
    </section>
  )
})

export function Back({
  onClick,
  children,
  disabled,
}: {
  onClick: () => void
  children: string
  disabled?: boolean
}) {
  return (
    <button type="button" className="link back" disabled={disabled} onClick={onClick}>
      <Icon>←</Icon>
      {children}
    </button>
  )
}
