import { useMemo, useState } from 'react'
import { when } from '../../projects/api.ts'
import type { Run } from '../../quality/types.ts'
import { suggestionsFor } from './suggestions.ts'
import type { Action } from '../actions.ts'
import { original, actionId, displayName, visible } from './fields.ts'
import { useCopy } from './useCopy.ts'

export function Recommendations({
  run,
  actions,
  add,
  disabled,
}: {
  run: Run | null
  actions: Action[]
  add: (a: Action) => void
  disabled: boolean
}) {
  const { t, lang, title } = useCopy()
  const suggestions = useMemo(() => (run ? suggestionsFor(run, lang) : []), [run, lang])
  const chosenIds = useMemo(() => new Set(actions.map(actionId)), [actions])
  const [query, search] = useState('')
  if (!run)
    return (
      <p className="caption">
        {t(
          'Для рекомендаций открой «Качество данных» и запусти аудит этой версии. Можно сразу добавить действия вручную.',
          'For suggestions, open Data quality and run an audit of this version. You can also add actions manually now.',
        )}
      </p>
    )
  const term = query.trim().toLowerCase()
  const filtered = term
    ? suggestions.filter(({ action }) =>
        original(run.data, action.columnId).toLowerCase().includes(term),
      )
    : suggestions
  return (
    <>
      <p className="caption">
        {t('По итогам аудита', 'Based on the audit')} · {when(run.time, lang)}
      </p>
      {!suggestions.length ? (
        <p>
          {t(
            'Аудит не выявил пропусков, проблем с заголовками или крайними пробелами.',
            'The audit found no missing values, header or outer whitespace issues.',
          )}
        </p>
      ) : (
        <>
          {suggestions.length > 8 && (
            <input
              type="search"
              aria-label={t('Поиск по столбцам', 'Search columns')}
              placeholder={t('Поиск по столбцам', 'Search columns')}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          )}
          <div className="prep-list" role="list">
            {filtered.map(({ action, detail }) => {
              const name = original(run.data, action.columnId)
              const chosen = chosenIds.has(actionId(action))
              const rename = action.kind === 'rename_column'
              return (
                <div key={actionId(action)} role="listitem" className="prep-recommend">
                  <div>
                    <b className="prep-name">{displayName(name)}</b>
                    {rename && action.newName && (
                      <>
                        {' '}
                        → <span className="prep-target">{visible(action.newName)}</span>
                      </>
                    )}
                    <p>{title(action.kind)}</p>
                    <p className="caption">{detail}</p>
                  </div>
                  <button
                    type="button"
                    className="link"
                    disabled={chosen || disabled}
                    aria-label={title(action.kind) + ' · ' + name}
                    onClick={() => add(action)}
                  >
                    {chosen ? t('В плане', 'In plan') : t('+ Добавить', '+ Add')}
                  </button>
                </div>
              )
            })}
          </div>
          {!filtered.length && <p className="caption">{t('Ничего не найдено.', 'No matches.')}</p>}
        </>
      )}
      <p className="caption">
        {t(
          'Все замечания и решения — в разделе «Качество данных».',
          'See Data quality for all findings and decisions.',
        )}
      </p>
    </>
  )
}
