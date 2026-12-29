import { useMemo, useState } from 'react'
import { useFocusedColumn } from '../../assistant/Ask.tsx'
import type { Dataset } from '../../projects/api.ts'
import type { Run } from '../../quality/types.ts'
import type { Action, Scope } from '../actions.ts'
import { actionId, blank, original, displayName } from './fields.ts'
import { MissingEditor } from './MissingEditor.tsx'
import { useCopy } from './useCopy.ts'

import { checkPlan } from './validation.ts'
import { PlannedActions } from './PlannedActions.tsx'

export function Plan({
  data,
  run,
  actions,
  change,
  preview,
  busy,
}: {
  data: Dataset
  run: Run | null
  actions: Action[]
  change: (actions: Action[]) => void
  preview: () => void
  busy: boolean
}) {
  const { t, n, title } = useCopy()
  const [columnId, setColumn] = useState('c0')
  useFocusedColumn(columnId)
  const [kind, setKind] = useState<Action['kind']>('trim_text')
  const [newName, name] = useState('')
  const [scope, setScope] = useState<Scope>(run ? 'audit' : 'blank')
  const [fill, setFill] = useState('')
  const [draft, edit] = useState(false)
  const candidate: Action =
    kind === 'trim_text'
      ? { kind, columnId }
      : kind === 'rename_column'
        ? { kind, columnId, newName }
        : kind === 'normalize_missing'
          ? { kind, columnId, scope: scope === 'empty' ? 'blank' : scope }
          : { kind, columnId, scope, value: fill }
  const { selected, invalidNames, missingValue, trimsMissing } = useMemo(
    () => checkPlan(data.columns, actions),
    [data.columns, actions],
  )
  const duplicate = selected.has(actionId(candidate))
  const incomplete =
    (kind === 'rename_column' && blank(newName)) || (kind === 'fill_missing' && blank(fill))
  const invalid = invalidNames.size > 0
  function reset() {
    edit(false)
    name('')
    setFill('')
    setScope(run ? 'audit' : 'blank')
    setKind('trim_text')
  }
  return (
    <section className="prep-plan">
      <div className="prep-tools">
        <h2>
          {t('План изменений', 'Change plan')} <span>· {n(actions.length)}</span>
        </h2>
        {!!actions.length && (
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => {
              change([])
              reset()
            }}
          >
            {t('Очистить план', 'Clear plan')}
          </button>
        )}
      </div>
      <PlannedActions
        actions={actions}
        change={change}
        busy={busy}
        data={data}
        run={run}
        invalidNames={invalidNames}
      />
      {invalid && (
        <p role="alert" className="notice">
          {t(
            'Проверь названия. У каждого столбца должно быть своё непустое название.',
            'Check the names. Each column needs a unique, non-empty name.',
          )}
        </p>
      )}
      {missingValue && (
        <p className="caption" role="status">
          {t('Укажи в плане, чем заполнить пропуски.', 'Enter a fill value in the change plan.')}
        </p>
      )}
      {trimsMissing && (
        <p className="caption">
          {t(
            'Пропуски определяются до обрезки пробелов. Для остальных ячеек уберём пробелы по краям.',
            'Missing cells are selected before trimming. Other cells will have outer whitespace trimmed.',
          )}
        </p>
      )}
      <form
        className="prep-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (duplicate || busy || incomplete) return
          change([...actions, candidate])
          reset()
        }}
      >
        <h3>{t('Добавить вручную', 'Add manually')}</h3>
        <div className="prep-fields">
          <label>
            {t('Столбец', 'Column')}
            <select
              value={columnId}
              disabled={busy}
              onChange={(e) => {
                setColumn(e.target.value)
                name('')
                setFill('')
                edit(true)
              }}
            >
              {data.columns.map((col, i) => (
                <option key={i} value={'c' + i}>
                  {displayName(col)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('Действие', 'Action')}
            <select
              value={kind}
              disabled={busy}
              onChange={(e) => {
                setKind(e.target.value as Action['kind'])
                setScope(run ? 'audit' : 'blank')
                edit(true)
              }}
            >
              <option value="trim_text">{title('trim_text')}</option>
              <option value="rename_column">{title('rename_column')}</option>
              <option value="normalize_missing">{title('normalize_missing')}</option>
              <option value="fill_missing">{title('fill_missing')}</option>
            </select>
          </label>
        </div>
        {'scope' in candidate ? (
          <MissingEditor
            action={candidate}
            run={run}
            col={original(data, columnId)}
            disabled={busy}
            change={(next) => {
              setScope(next.scope)
              if (next.kind === 'fill_missing') setFill(next.value)
              edit(true)
            }}
          />
        ) : kind === 'rename_column' ? (
          <label>
            {t('Новое название', 'New name')}
            <input
              required
              maxLength={1000}
              value={newName}
              disabled={busy}
              onChange={(e) => {
                name(e.target.value)
                edit(true)
              }}
            />
          </label>
        ) : (
          <p className="caption">
            {t(
              'Пробелы внутри текста останутся. Ячейки, где есть только пробелы, станут пустыми.',
              'Internal spacing stays intact. Whitespace-only cells will become empty.',
            )}
          </p>
        )}
        <div className="prep-tools">
          <button className="outline" type="submit" disabled={busy || duplicate || incomplete}>
            {duplicate ? t('Уже в плане', 'Already in plan') : t('Добавить действие', 'Add action')}
          </button>
          {draft && (
            <button className="link" type="button" disabled={busy} onClick={reset}>
              {t('Отменить ввод', 'Discard input')}
            </button>
          )}
        </div>
      </form>
      {draft && !!actions.length && (
        <p className="caption">
          {duplicate
            ? t(
                'Измени действие в плане или отмени ввод.',
                'Edit this action in the plan or discard your input.',
              )
            : t(
                'Сначала добавь действие или отмени ввод.',
                'Add the action or discard your input first.',
              )}
        </p>
      )}
      <div className="prep-tools prep-next">
        <span className="caption">
          {t('Исходная таблица сохранится.', 'Your original will be preserved.')}
        </span>
        <button
          className="primary"
          type="button"
          disabled={busy || !actions.length || invalid || missingValue || draft}
          onClick={preview}
        >
          {t('Предпросмотр', 'Preview')}
        </button>
      </div>
    </section>
  )
}
