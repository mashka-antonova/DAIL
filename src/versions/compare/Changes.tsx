import { useState } from 'react'
import { pageSize, get } from '../../projects/api.ts'
import { useResource } from '../../projects/library.ts'
import { Notice, Loading } from '../../projects/shared.tsx'
import { useNumbers, Matrix, Pages } from '../../quality/Charts.tsx'
import { useDail } from '../../ui.tsx'
import { Charts } from './Charts.tsx'
import { type Snapshot, type Pair, type Difference, indexOf, columnName } from './model.ts'
import { visible, SpaceGuide } from './Whitespace.tsx'

const diffPath = (base: string, a: Snapshot, b: Snapshot, offset: number) =>
  base + '/' + a.versionId + '/compare/' + b.versionId + '?offset=' + offset + '&limit=' + pageSize

export function Comparison({ a, b, base }: Pair) {
  const { t } = useDail()
  const different = a.sourceVersionId !== b.sourceVersionId
  const path = a === b || different ? '' : diffPath(base, a, b, 0)
  const { value, error, refresh } = useResource<Difference>(path, (s) => get(path, s))
  if (error) return <Notice error={error} retry={refresh} />
  if (path && !value) return <Loading />
  const first = value?.changes[0] ?? value?.headers[0]
  return (
    <>
      {different && (
        <p className="qa-note">
          {t(
            'Это разные выгрузки. Номера строк могут относиться к разным записям. Сравнивай количество строк, категории и пропуски на графиках.',
            'These uploads may contain different records at the same row number. Compare row counts, category frequencies and missing values below.',
          )}
        </p>
      )}
      {value && <Changes a={a} b={b} base={base} diff={value} />}
      <Charts a={a} b={b} base={base} initial={first?.columnId ?? 'c0'} />
    </>
  )
}

function Changes({ a, b, base, diff }: Pair & { diff: Difference }) {
  const { t, n } = useNumbers()
  const [offset, move] = useState(0)
  const path = offset ? diffPath(base, a, b, offset) : ''
  const { value, error, refresh } = useResource<Difference>(path, (s) => get(path, s))
  const page = offset ? value : diff
  const before = t('До', 'Before') + ' ' + a.version
  const after = t('После', 'After') + ' ' + b.version
  const facts: [string, number][] = [
    [t('Изменено заголовков', 'Headers changed'), diff.changedHeaders],
    [t('Изменено ячеек', 'Cells changed'), diff.changedCells],
    [t('Затронуто записей', 'Records affected'), diff.changedRows],
    [t('Новых пустых ячеек', 'New empty cells'), diff.newEmpty],
  ]
  return (
    <>
      <div className="qp-overview">
        <dl className="qp-facts">
          {facts.map(([name, total]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{n(total)}</dd>
            </div>
          ))}
        </dl>
      </div>
      {!diff.changedHeaders && !diff.changedCells ? (
        <p className="caption">
          {t('Заголовки и значения совпадают.', 'Headers and values are identical.')}
        </p>
      ) : (
        <div className="qp-block vc-changes">
          {!!diff.changedHeaders && (
            <>
              <h3>{t('Изменённые заголовки', 'Changed headers')}</h3>
              <Matrix
                caption={t('Изменённые заголовки', 'Changed headers')}
                numeric={[0]}
                labels={[t('№ столбца', 'Column no.'), before, after]}
                rows={diff.headers.map((h) => [
                  n(indexOf(h.columnId) + 1),
                  <code>{visible(h.before)}</code>,
                  <code>{visible(h.after)}</code>,
                ])}
              />
            </>
          )}
          {!!diff.changedCells && (
            <>
              <div className="qp-row">
                <h3>{t('Изменённые ячейки', 'Changed cells')}</h3>
                <Pages offset={offset} step={pageSize} count={diff.total} move={move} />
              </div>
              {error ? (
                <Notice error={error} retry={refresh} />
              ) : page ? (
                <Matrix
                  caption={t('Изменённые ячейки', 'Changed cells')}
                  numeric={[0]}
                  labels={[t('№ записи', 'Record no.'), t('Столбец', 'Column'), before, after]}
                  rows={page.changes.map((c) => [
                    n(c.record),
                    <div className="qp-wrap">{columnName(a, b, indexOf(c.columnId))}</div>,
                    <code>{visible(c.before)}</code>,
                    <code>{visible(c.after)}</code>,
                  ])}
                />
              ) : (
                <Loading />
              )}
            </>
          )}
          <SpaceGuide
            values={[...diff.headers, ...(page?.changes ?? [])].flatMap((c) => [c.before, c.after])}
          />
        </div>
      )}
    </>
  )
}
