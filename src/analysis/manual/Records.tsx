import { useEffect, useRef, useState, useMemo } from 'react'
import { useDail } from '../../ui.tsx'
import { get, pageSize } from '../../projects/api.ts'
import { useResource } from '../../projects/library.ts'
import { Loading, Notice, numericColumns } from '../../projects/shared.tsx'
import { Pages } from '../../quality/Charts.tsx'
import { locale } from '../../core/demo.ts'
import { field, groupName } from './answerDetails.ts'
import type { AnswerProps } from './Answer.tsx'

type RowPage = { total: number; rows: { id: number; cells: string[] }[] }

export function Records({ data, entry, path, bucket, step }: AnswerProps & { bucket?: number }) {
  const { t, state } = useDail()
  const [offset, move] = useState(0)
  const [spaces, setSpaces] = useState(false)
  const url =
    path +
    '/' +
    entry.id +
    '/records?page=' +
    (offset / pageSize + 1) +
    (step ? '&step=' + step : '') +
    (bucket === undefined ? '' : '&bucket=' + bucket)
  const { value, error, refresh } = useResource<RowPage>(url, (signal) => get(url, signal))
  const numeric = useMemo(() => numericColumns(value?.rows.map((r) => r.cells) ?? []), [value])
  const { spec } = entry
  const marked = new Set([spec.group, spec.measure, ...spec.filters.map((f) => f.column)])
  const title = t('Записи таблицы', 'Source records') + ' · ' + data.version
  return (
    <section className="qa-records raw-grid">
      <div className="qa-line">
        <label className="space-toggle">
          <input type="checkbox" checked={spaces} onChange={(e) => setSpaces(e.target.checked)} />
          {t('Показать пробелы', 'Show spaces')}
        </label>
        {value && (
          <div className="qp">
            <Pages offset={offset} count={value.total} move={move} step={pageSize} />
          </div>
        )}
      </div>
      {error ? (
        <Notice error={error} retry={refresh} />
      ) : !value ? (
        <Loading />
      ) : (
        <div className="table-scroll" key={offset} role="region" tabIndex={0} aria-label={title}>
          <table>
            <thead>
              <tr>
                <th scope="col">№</th>
                {data.columns.map((name, i) => (
                  <th key={i} scope="col" data-number={numeric[i] || undefined}>
                    <div>{name}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {value.rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{r.id.toLocaleString(locale(state.lang))}</th>
                  {r.cells.map((cell, i) => (
                    <td
                      key={i}
                      data-number={numeric[i] || undefined}
                      className={marked.has('c' + i) ? 'qa-mark' : ''}
                    >
                      <div>
                        {cell === ''
                          ? '∅'
                          : spaces
                            ? cell.replaceAll(' ', '␣').replaceAll('\t', '⇥')
                            : cell}
                      </div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="caption">
        {t('№ — номер записи в версии ', '№ is the record number in version ')}
        {data.version}. {t('∅ — пустое поле.', '∅ marks an empty field.')}
      </p>
    </section>
  )
}

export function Drilldown({
  close,
  bucket,
  ...props
}: AnswerProps & { close: () => void; bucket: number | null }) {
  const { t, state } = useDail()
  const node = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = node.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const { result, spec } = props.entry
  const group = bucket === null ? undefined : result.groups[bucket]
  const title = group
    ? field(props.data, spec.group) + ' · ' + groupName(group, spec.period, t)
    : t('Записи после отбора', 'Matching records')
  const count = group?.count ?? result.matched
  const used = group?.valid ?? result.valid
  return (
    <dialog className="qa-source" ref={node} aria-label={title} onCancel={close}>
      <div className="dialog-head">
        <h2>{title}</h2>
        <button type="button" className="outline" onClick={close}>
          {t('Закрыть', 'Close')} ×
        </button>
      </div>
      <div className="dialog-body">
        {used < count && (
          <p>
            {t(
              'Здесь показаны все отобранные записи. В расчёт вошло ',
              'Showing all matching records. Values used in this calculation · ',
            )}
            {used.toLocaleString(locale(state.lang))} {t('из', 'of')}{' '}
            {count.toLocaleString(locale(state.lang))}.
          </p>
        )}
        <Records {...props} bucket={bucket ?? undefined} />
      </div>
    </dialog>
  )
}
