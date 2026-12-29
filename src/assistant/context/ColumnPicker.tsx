import { memo } from 'react'
import { useDail } from '../../ui.tsx'
import { label } from '../../quality/words.ts'
import type { Entries } from '../dictionary/model.ts'
import { toggle, type fieldSelection } from './selection.ts'

type Props = {
  value: Entries
  all: string[]
  columns: string[]
  selection: ReturnType<typeof fieldSelection>
  lock: boolean
  meaning: boolean
  select: (columns: string[]) => void
}

// Typing the question never changes the column checkboxes.
export const ColumnPicker = memo(function ColumnPicker({
  value,
  all,
  columns,
  selection,
  lock,
  meaning,
  select,
}: Props) {
  const { t } = useDail()
  return (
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
              checked={selection.selected.has(f.columnId)}
              disabled={lock}
              onChange={() => select(toggle(columns, f.columnId))}
            />
            <span>
              {f.name} <code>→ {f.alias}</code> · {label(f.type, t)}
              {meaning && selection.allowed.has(f.columnId)
                ? t(' · с описанием', ' · with meaning')
                : ''}
            </span>
          </label>
        ))}
      </div>
    </details>
  )
})
