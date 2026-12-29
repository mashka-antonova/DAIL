import type { Dataset } from '../../projects/api.ts'
import type { Run } from '../../quality/types.ts'
import type { Action } from '../actions.ts'
import { actionId, original, displayName } from './fields.ts'
import { MissingEditor } from './MissingEditor.tsx'
import { useCopy } from './useCopy.ts'

export function PlannedActions({
  actions,
  change,
  busy,
  data,
  run,
  invalidNames,
}: {
  actions: Action[]
  change: (next: Action[]) => void
  busy: boolean
  data: Dataset
  run: Run | null
  invalidNames: ReadonlySet<string>
}) {
  const { t, title } = useCopy()
  return !actions.length ? (
    <p className="caption">
      {t(
        'Добавь рекомендации или выбери действия вручную. Все изменения сохранятся вместе в одной новой версии.',
        'Add suggestions or select actions manually. All changes will be saved together as one new version.',
      )}
    </p>
  ) : (
    <div className="prep-list">
      {actions.map((a, i) => {
        const col = original(data, a.columnId)
        const invalidName = a.kind === 'rename_column' && invalidNames.has(a.newName)
        return (
          <div className="prep-action" key={actionId(a)}>
            <span className="minor">{i + 1}</span>
            <div>
              <b className="prep-name">{displayName(col)}</b>
              {a.kind === 'trim_text' ? (
                <p>{title(a.kind)}</p>
              ) : 'scope' in a ? (
                <MissingEditor
                  inPlan
                  col={col}
                  action={a}
                  run={run}
                  disabled={busy}
                  change={(next) => change(actions.map((x) => (x === a ? next : x)))}
                />
              ) : (
                <label>
                  {t('Новое название', 'New name')}
                  <input
                    aria-label={t('Новое название', 'New name') + ' · ' + col}
                    maxLength={1000}
                    value={a.newName}
                    disabled={busy}
                    aria-invalid={invalidName}
                    onChange={(e) =>
                      change(actions.map((x) => (x === a ? { ...a, newName: e.target.value } : x)))
                    }
                  />
                </label>
              )}
            </div>
            <button
              type="button"
              className="link"
              disabled={busy}
              aria-label={t('Убрать действие', 'Remove action') + ' ' + (i + 1) + ' · ' + col}
              onClick={() => change(actions.filter((x) => x !== a))}
            >
              {t('Убрать', 'Remove')}
            </button>
          </div>
        )
      })}
    </div>
  )
}
