import { Fragment, useState } from 'react'
import { number, post } from '../../projects/api.ts'
import { useResource } from '../../projects/library.ts'
import { Loading, Notice } from '../../projects/shared.tsx'
import { useDail } from '../../ui.tsx'
import { labels, money, type Details, type Entry, type Request } from './model.ts'

type Page = { offset: number; total: number; pageSize: number; move: (offset: number) => void }

function Pager({ offset, total, pageSize, move }: Page) {
  const {
    t,
    state: { lang },
  } = useDail()
  const end = Math.min(offset + pageSize, total)
  return (
    <div className="tool-actions">
      {total > pageSize && (
        <button
          className="link"
          type="button"
          disabled={!offset}
          onClick={() => move(offset - pageSize)}
        >
          ← {t('Назад', 'Previous')}
        </button>
      )}
      <span className="caption">
        {number(offset + 1, lang)}–{number(end, lang)} {t('из', 'of')} {number(total, lang)}
      </span>
      {total > pageSize && (
        <button className="link" type="button" disabled={end === total} onClick={() => move(end)}>
          {t('Далее', 'Next')} →
        </button>
      )}
    </div>
  )
}

function Records({ entry, pair, path }: Request & { entry: Entry }) {
  const {
    t,
    state: { lang },
  } = useDail()
  const [offset, move] = useState(0)
  const { value, error, refresh } = useResource<Details>(entry.anchor + '/' + offset, (signal) =>
    post(path + '/records', { ...pair, anchor: entry.anchor, offset }, signal),
  )
  if (error) return <Notice error={error} retry={refresh} />
  if (!value) return <Loading />
  return (
    <div className="rc-records">
      <strong>{t('Исходные записи', 'Source records')}</strong>
      <table>
        <thead>
          <tr>
            <th>{t('Таблица', 'Table')}</th>
            <th data-number>№</th>
            <th>{t('В ячейке', 'Original')}</th>
            <th data-number>{t('Учтено', 'Included')}</th>
          </tr>
        </thead>
        <tbody>
          {value.rows.map((row) => (
            <tr key={row.side + '-' + row.record}>
              <td>{row.side === 1 ? t('Первая', 'First') : t('Вторая', 'Second')}</td>
              <td data-number>{number(row.record, lang)}</td>
              <td className="rc-key">
                {row.original || '∅'}
                {row.truncated && '…'}
              </td>
              <td data-number>
                {row.amount === null ? t('Исключено', 'Excluded') : money(row.amount, lang)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pager
        offset={offset}
        total={entry.leftCount + entry.rightCount}
        pageSize={value.pageSize}
        move={move}
      />
    </div>
  )
}

export function Entries({ entries, path, pair, ...page }: Request & Page & { entries: Entry[] }) {
  const {
    t,
    state: { lang },
  } = useDail()
  const [active, open] = useState<number>()
  const reasons = labels(t)
  return (
    <>
      <div
        className="tool-scroll"
        tabIndex={0}
        role="region"
        aria-label={t('Расхождения по ключам', 'Differences by key')}
      >
        <table>
          <thead>
            <tr>
              <th>{t('Ключ', 'Key')}</th>
              <th>{t('Причина', 'Reason')}</th>
              <th data-number>{t('Первая', 'First')}</th>
              <th data-number>{t('Вторая', 'Second')}</th>
              <th data-number>{t('Разница', 'Difference')}</th>
              <th>{t('Записи', 'Records')}</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <Fragment key={entry.anchor}>
                <tr>
                  <td className="rc-key">
                    {entry.keys.map((key, i) => (
                      <div key={i}>{key.trim() ? key : '∅'}</div>
                    ))}
                    {entry.truncated && '…'}
                  </td>
                  <td>
                    {reasons[entry.reason]}
                    {entry.invalid > 0 && (
                      <div className="caption">
                        {t('Исключено сумм', 'Amounts excluded')} · {number(entry.invalid, lang)}
                      </div>
                    )}
                  </td>
                  <td data-number>{entry.leftCount ? money(entry.left, lang) : '—'}</td>
                  <td data-number>{entry.rightCount ? money(entry.right, lang) : '—'}</td>
                  <td data-number>{money(entry.difference, lang)}</td>
                  <td>
                    <button
                      type="button"
                      className="link"
                      aria-expanded={entry.anchor === active}
                      onClick={() => open(active === entry.anchor ? undefined : entry.anchor)}
                    >
                      {t('Строки', 'Rows')} · {number(entry.leftCount, lang)} +{' '}
                      {number(entry.rightCount, lang)}
                    </button>
                  </td>
                </tr>
                {active === entry.anchor && (
                  <tr>
                    <td colSpan={6}>
                      <Records entry={entry} path={path} pair={pair} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <Pager {...page} />
    </>
  )
}
