import { useState } from 'react'
import { Ask } from '../../assistant/Ask.tsx'
import { get } from '../../projects/api.ts'
import { useResource } from '../../projects/library.ts'
import { Notice, Loading } from '../../projects/shared.tsx'
import { useNumbers } from '../../quality/Charts.tsx'
import { CategoryChart, MissingChart } from './Distributions.tsx'
import {
  type Snapshot,
  distributionPath,
  type Result,
  type Pair,
  type Focus,
  indexOf,
  type Panel,
  columnName,
} from './model.ts'
import { Records } from './Records.tsx'

function useDistribution(base: string, snapshot: Snapshot, columnId: string, enabled = true) {
  const path = enabled ? distributionPath(base, snapshot) + '?column_id=' + columnId : ''
  return useResource<Result>(path, (s) => get(path, s))
}

export function Charts({ a, b, base, initial }: Pair & { initial: string }) {
  const { t, n } = useNumbers()
  const [columnId, choose] = useState(initial)
  const [focus, show] = useState<Focus>()
  const left = useDistribution(base, a, columnId)
  const right = useDistribution(base, b, columnId, a !== b)
  const column = indexOf(columnId)
  const panels: Panel[] = []
  if (left.value) panels.push({ snapshot: a, result: left.value })
  if (right.value) panels.push({ snapshot: b, result: right.value })
  const error = left.error ?? right.error
  return (
    <>
      <div className="qp-toolbar">
        <label>
          {t('Столбец для сравнения', 'Comparison column')}
          <select
            aria-label={t('Столбец для сравнения', 'Comparison column')}
            value={columnId}
            onChange={(e) => choose(e.target.value)}
          >
            {a.columns.map((_, i) => (
              <option key={i} value={'c' + i}>
                {columnName(a, b, i)}
              </option>
            ))}
          </select>
        </label>
        <p className="caption">
          {t('Записей', 'Records')} · {n(a.rows)}
          {a !== b &&
            (a.rows === b.rows
              ? t(' в каждой версии', ' in each version')
              : ' (' + a.version + ') / ' + n(b.rows) + ' (' + b.version + ')')}
        </p>
        {a.sourceVersionId === b.sourceVersionId && (
          <Ask
            section="comparison"
            columnId={columnId}
            beforeId={a === b ? undefined : a.versionId}
            afterId={a === b ? undefined : b.versionId}
          />
        )}
      </div>
      {error ? (
        <Notice
          error={error}
          retry={() => {
            if (left.error) left.refresh()
            if (right.error) right.refresh()
          }}
        />
      ) : !left.value || (a !== b && !right.value) ? (
        <Loading />
      ) : !a.rows || !b.rows ? (
        <p className="caption">
          {t(
            'В одной из версий есть только заголовки. Для построения графиков нужны записи.',
            'One version has only headers. Charts need records.',
          )}
        </p>
      ) : (
        <>
          <CategoryChart panels={panels} column={column} show={show} />
          <MissingChart panels={panels} show={show} />
        </>
      )}
      {focus && <Records base={base} focus={focus} close={() => show(undefined)} />}
    </>
  )
}
