import { useState, useEffect, useRef } from 'react'
import { type Dataset, type Issue, pageSize, get, when } from '../../projects/api.ts'
import { useResource } from '../../projects/library.ts'
import { Notice, Loading } from '../../projects/shared.tsx'
import { visible, original } from './fields.ts'
import { type Preview, outdated } from './model.ts'
import { useCopy } from './useCopy.ts'

export function PreviewDetails({
  data,
  preview,
  base,
  warn,
}: {
  data: Dataset
  preview: Preview
  base: string
  warn: (issue: Issue) => void
}) {
  const { t, lang, n } = useCopy()
  const [offset, setOffset] = useState(0)
  const [marks, setMarks] = useState(true)
  const show = (s: string) => (marks ? visible(s) : s || '∅')
  const path = offset
    ? base + '/previews/' + preview.id + '?offset=' + offset + '&limit=' + pageSize
    : ''
  const { value, error, refresh } = useResource<Preview>(path, (signal) => get(path, signal))
  useEffect(() => {
    if (error && outdated(error)) warn(error)
  }, [error, warn])
  const page = offset ? value : preview
  const area = useRef<HTMLDivElement>(null)
  function move(to: number) {
    setOffset(to)
    area.current?.scrollIntoView({ block: 'nearest' })
  }
  const metrics = [
    [t('Изменено заголовков', 'Headers changed'), n(preview.changedHeaders)],
    [t('Изменено ячеек', 'Cells changed'), n(preview.changedCells)],
    [
      t('Затронуто записей', 'Affected records'),
      n(preview.changedRows) + t(' из ', ' of ') + n(data.rows),
    ],
    [t('Новых пустых ячеек', 'New empty cells'), n(preview.newEmpty)],
  ]
  return (
    <>
      <dl className="prep-stats">
        {metrics.map(([caption, value]) => (
          <div key={caption}>
            <dt>{caption}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="prep-tools">
        <label className="check">
          <input type="checkbox" checked={marks} onChange={(e) => setMarks(e.target.checked)} />
          {t('Показать пробелы', 'Show whitespace')}
        </label>
        <span className="caption">
          {t('∅ — пустая ячейка.', '∅ marks an empty cell.')}{' '}
          {marks &&
            t(
              '␣ — пробел, ⇥ — табуляция, ↵ и ␍ — переносы строк, ⍽ — другие пробельные символы.',
              '␣ space, ⇥ tab, ↵ and ␍ line endings, ⍽ other whitespace.',
            )}
        </span>
      </div>
      {!!preview.headers.length && (
        <section>
          <h3>{t('Заголовки', 'Headers')}</h3>
          <div
            className="table-scroll"
            tabIndex={0}
            role="region"
            aria-label={t('Заголовки', 'Headers')}
          >
            <table>
              <thead>
                <tr>
                  <th>{t('Столбец', 'Column')}</th>
                  <th>{t('До', 'Before')}</th>
                  <th>{t('После', 'After')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.headers.map((h) => (
                  <tr key={h.columnId}>
                    <td>{Number(h.columnId.slice(1)) + 1}</td>
                    <td>{show(h.before)}</td>
                    <td className="prep-target">{show(h.after)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {!!preview.columns.length && (
        <section>
          <h3>{t('Изменения по столбцам', 'Changes by column')}</h3>
          {preview.columns
            .filter((c) => c.missingAction)
            .map((c) => (
              <p key={c.columnId} className="caption">
                <b>{show(c.name)}</b> ·{' '}
                {c.missingAction === 'fill_missing'
                  ? t('Заполнено', 'Filled')
                  : t('Приведено к пустым', 'Standardized as empty')}{' '}
                {n(c.replacedMissing ?? 0)}
                {t(' из ', ' of ')}
                {n(c.selectedMissing ?? 0)} {t('выбранных ячеек', 'selected cells')}
              </p>
            ))}
          <div
            className="table-scroll prep-trim"
            role="region"
            tabIndex={0}
            aria-label={t('Результаты по столбцам', 'Results by column')}
          >
            <table>
              <thead>
                <tr>
                  <th>{t('Столбец', 'Column')}</th>
                  <th>{t('Изменено ячеек', 'Changed cells')}</th>
                  <th>{t('Станут пустыми', 'New empty cells')}</th>
                  <th>{t('Вариантов до', 'Variants before')}</th>
                  <th>{t('Вариантов после', 'Variants after')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.columns.map((c) => (
                  <tr key={c.columnId}>
                    <td>{show(c.name)}</td>
                    <td data-label={t('Изменено ячеек', 'Changed cells')}>{n(c.changedCells)}</td>
                    <td data-label={t('Станут пустыми', 'New empty cells')}>{n(c.newEmpty)}</td>
                    <td data-label={t('Вариантов до', 'Variants before')}>
                      {n(c.mergedValues + c.mergedGroups)}
                    </td>
                    <td data-label={t('Вариантов после', 'Variants after')}>{n(c.mergedGroups)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="caption">
            {t(
              'Считаем только варианты, которые объединятся после изменений. Все строки сохранятся.',
              'Only variants that merge after the changes are counted. All rows are preserved.',
            )}
            {preview.mergedValues > 0 &&
              ' ' +
                t('Разных значений станет меньше на ', 'Distinct values will decrease by ') +
                n(preview.mergedValues) +
                '.'}
          </p>
        </section>
      )}
      {!!preview.changedCells && (
        <section ref={area}>
          <div className="prep-tools">
            <h3>{t('Изменённые ячейки', 'Changed cells')}</h3>
            {preview.total > pageSize && (
              <div className="prep-tools">
                <button
                  className="outline"
                  type="button"
                  disabled={!offset}
                  onClick={() => move(offset - pageSize)}
                >
                  ← {t('Назад', 'Back')}
                </button>
                <span aria-live="polite">
                  {n(offset + 1)}–{n(Math.min(offset + pageSize, preview.total))} {t('из', 'of')}{' '}
                  {n(preview.total)}
                </span>
                <button
                  className="outline"
                  type="button"
                  disabled={offset + pageSize >= preview.total}
                  onClick={() => move(offset + pageSize)}
                >
                  {t('Далее', 'Next')} →
                </button>
              </div>
            )}
          </div>
          {error ? (
            !outdated(error) && <Notice error={error} retry={refresh} />
          ) : !page ? (
            <Loading />
          ) : (
            <div
              className="table-scroll"
              role="region"
              key={offset}
              tabIndex={0}
              aria-label={t('Изменённые ячейки', 'Changed cells')}
            >
              <table>
                <thead>
                  <tr>
                    <th>{t('№ записи', 'Record no.')}</th>
                    <th>{t('Столбец', 'Column')}</th>
                    <th>{t('До', 'Before')}</th>
                    <th>{t('После', 'After')}</th>
                  </tr>
                </thead>
                <tbody>
                  {page.changes.map((c) => (
                    <tr key={c.record + '/' + c.columnId}>
                      <td>{n(c.record)}</td>
                      <td>{show(original(data, c.columnId))}</td>
                      <td>{show(c.before)}</td>
                      <td className="prep-target">{show(c.after)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      <p className="caption">
        {t('Предпросмотр действует до', 'Preview expires')} {when(preview.expiresAt, lang)}.{' '}
        {t(
          'Переключение версии отменит предпросмотр.',
          'Switching versions will invalidate this preview.',
        )}
      </p>
    </>
  )
}
