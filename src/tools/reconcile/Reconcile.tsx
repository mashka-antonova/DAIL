import { useState } from 'react'
import { get, recordPath, type Dataset, type Overview } from '../../projects/api.ts'
import { useResource } from '../../projects/library.ts'
import { Notice } from '../../projects/shared.tsx'
import { useDail } from '../../ui.tsx'
import type { History } from '../../versions/compare/model.ts'
import { complete, initial, type Pair, type Source } from './model.ts'
import { Report } from './Report.tsx'
import { SourcePicker } from './SourcePicker.tsx'

function useHistory(project: string, dataset: string) {
  const path = dataset ? recordPath(project, dataset) + '/versions' : ''
  return useResource<History>(path, (s) => get(path, s))
}

function toggleKey(source: Source, enabled: boolean) {
  return { ...source, keys: enabled ? [source.keys[0]!, ''] : [source.keys[0]!] }
}

export function Reconcile({ project, data }: { project: Overview; data: Dataset }) {
  const { t } = useDail()
  const [left, updateLeft] = useState(() => initial(data))
  const [right, updateRight] = useState(() => {
    const other = project.datasets.find((d) => d.id !== data.id)
    if (other) return initial(other)
    return { ...initial(data), versionId: data.parentId ?? data.versionId }
  })
  const [result, compare] = useState<Pair>()
  const first = useHistory(project.id, left.datasetId)
  const shared = right.datasetId === left.datasetId
  const alternate = useHistory(project.id, shared ? '' : right.datasetId)
  const second = shared ? first : alternate
  const same = shared && left.versionId === right.versionId
  const compound = left.keys.length === 2
  const valid = complete(left) && complete(right)
  const ready = first.value && second.value && valid && !same

  function change(left: Source, right: Source) {
    compare(undefined)
    updateLeft(left)
    updateRight(right)
  }

  return (
    <div className="tool-stack rc">
      <form
        className="paper tool-card"
        onSubmit={(e) => {
          e.preventDefault()
          if (ready) compare({ left, right })
        }}
      >
        <p>
          {t(
            'Выбери две таблицы или версии. Для каждой укажи общий ключ, например номер заказа, и суммы в одной валюте.',
            'Choose two tables or versions. Pick a shared key such as order ID, and amounts in the same currency.',
          )}
        </p>
        <div className="tool-fields">
          <SourcePicker
            project={project}
            index={1}
            source={left}
            history={first.value}
            change={(source) => change(source, right)}
          />
          <SourcePicker
            project={project}
            index={2}
            source={right}
            history={second.value}
            change={(source) => change(left, source)}
          />
        </div>
        <label className="rc-checkbox">
          <input
            type="checkbox"
            checked={compound}
            onChange={(e) => {
              change(toggleKey(left, e.target.checked), toggleKey(right, e.target.checked))
            }}
          />
          {t(
            'Сопоставить по двум полям, например по заказу и товару',
            'Match two fields, for example order and item',
          )}
        </label>
        <p className="caption">
          {t(
            'Ключи сравниваются точно, с учётом пробелов и регистра. Строки с одинаковым ключом суммируются отдельно в каждой таблице. Пустые ключи остаются без пары.',
            'Keys are case and space sensitive. Repeated keys are totalled separately in each table. Blank keys remain unmatched.',
          )}
        </p>
        {first.error && <Notice error={first.error} retry={first.refresh} />}
        {!shared && second.error && <Notice error={second.error} retry={second.refresh} />}
        {same ? (
          <p className="caption">
            {t(
              'Выбери другую версию или добавь в проект вторую таблицу для сверки.',
              'Select another version or add a second table to the project.',
            )}
          </p>
        ) : (
          !valid && (
            <p className="caption">
              {t(
                'Для ключей и суммы выбери разные столбцы в каждой таблице.',
                'Select distinct columns for keys and amount in each table.',
              )}
            </p>
          )
        )}
        <div className="tool-actions">
          <button type="submit" className="primary" disabled={!ready || !!result}>
            {t('Сверить суммы', 'Compare totals')}
          </button>
        </div>
      </form>
      {result && <Report pair={result} path={'/projects/' + project.id + '/tools/reconcile'} />}
    </div>
  )
}
