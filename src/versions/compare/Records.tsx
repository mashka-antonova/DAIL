import { useRef, useState, useEffect } from 'react'
import { pageSize, get } from '../../projects/api.ts'
import { useResource } from '../../projects/library.ts'
import { numericColumns, Notice, Loading } from '../../projects/shared.tsx'
import { useNumbers, Pages } from '../../quality/Charts.tsx'
import { type Focus, distributionPath, type RecordsPage } from './model.ts'
import { visible, SpaceGuide } from './Whitespace.tsx'

export function Records({ focus, base, close }: { focus: Focus; base: string; close: () => void }) {
  const { t, n } = useNumbers()
  const { snapshot, column, bucket, title } = focus
  const dialog = useRef<HTMLDialogElement>(null)
  const [offset, move] = useState(0)
  const path =
    distributionPath(base, snapshot) +
    '/rows?' +
    new URLSearchParams({
      column_id: 'c' + column,
      bucket,
      offset: String(offset),
      limit: String(pageSize),
    })
  const { value, error, refresh } = useResource<RecordsPage>(path, (s) => get(path, s))
  const numeric = numericColumns(value?.rows.map((r) => r.values) ?? [])
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog className="vc-records" ref={dialog} onCancel={close} aria-labelledby="vc-record-title">
      <div className="qp-row">
        <p className="minor">
          {snapshot.version} · {snapshot.columns[column]}
        </p>
        <button type="button" className="outline" onClick={close}>
          {t('Закрыть', 'Close')} ×
        </button>
      </div>
      <h2 id="vc-record-title">{title}</h2>
      {error ? (
        <Notice error={error} retry={refresh} />
      ) : value ? (
        <div className="raw-grid">
          <div className="qp-row">
            <h3>{t('Исходные номера записей', 'Original record numbers')}</h3>
            <Pages offset={offset} step={pageSize} move={move} count={value.total} />
          </div>
          <div className="table-scroll" tabIndex={0} role="region" aria-label={title}>
            <table>
              <thead>
                <tr>
                  <th scope="col">№</th>
                  {snapshot.columns.map((v, i) => (
                    <th key={i} scope="col" data-number={numeric[i] || undefined}>
                      <div>{v}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {value.rows.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{n(r.id)}</th>
                    {r.values.map((v, i) => (
                      <td
                        key={i}
                        className={column === i ? 'vc-hit' : ''}
                        data-number={numeric[i] || undefined}
                      >
                        <div>{visible(v)}</div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <SpaceGuide values={value.rows.flatMap((r) => r.values)} />
        </div>
      ) : (
        <Loading />
      )}
    </dialog>
  )
}
