import { useNumbers, Chart } from '../../quality/Charts.tsx'
import type { GraphProps } from './model.ts'
import { visible, SpaceGuide } from './Whitespace.tsx'

export function CategoryChart({ panels, column, show }: GraphProps & { column: number }) {
  const { t, fraction, n, pct } = useNumbers()
  const groups = panels.map(({ snapshot, result }) => {
    const items = result.categories.map((c) => ({
      bucket: c.bucket,
      title: c.truncated ? '#' + c.bucket + ' · ' + visible(c.value) + '…' : visible(c.value),
      count: c.count,
    }))
    if (result.other > 0)
      items.push({ bucket: 'other', title: t('∑ Остальные', '∑ Other'), count: result.other })
    items.push({
      bucket: 'missing',
      title: t('∅ Пусто', '∅ Missing'),
      count: result.missing[column]!,
    })
    return { snapshot, total: result.total, items }
  })
  const max = Math.max(1, ...groups.flatMap((g) => g.items.map((p) => p.count)))
  return (
    <div className="qp-block">
      <Chart
        title={t('Частоты категорий', 'Category frequencies')}
        numeric={[3, 4]}
        axis={t(
          'Для каждой категории показаны число записей и доля от общего числа в версии. Нажми на столбец, чтобы увидеть записи.',
          'Each category shows its count and share of all records in that version. Select a bar to see the records.',
        )}
        labels={[
          t('Версия', 'Version'),
          t('Столбец', 'Column'),
          t('Категория', 'Category'),
          t('Записей', 'Records'),
          t('Доля', 'Share'),
        ]}
        rows={groups.flatMap(({ snapshot, total, items }) =>
          items.map(({ bucket, title, count }) => [
            snapshot.version,
            <div className="qp-wrap">{snapshot.columns[column]}</div>,
            <code>{title}</code>,
            count ? (
              <button
                type="button"
                className="qp-link"
                onClick={() => show({ snapshot, column, bucket, title })}
              >
                {n(count)}
              </button>
            ) : (
              n(count)
            ),
            pct(count, total),
          ]),
        )}
      >
        <div className="vc-frequencies">
          {groups.map(({ snapshot, total, items }, side) => (
            <section key={snapshot.version} data-side={side}>
              <div className="vc-label">
                {snapshot.version} · {snapshot.columns[column]}
              </div>
              <div
                className="vc-scroll"
                tabIndex={0}
                role="region"
                aria-label={snapshot.version + ' · ' + snapshot.columns[column]}
              >
                <div className="vc-columns">
                  {items.map(({ bucket, title, count }) => {
                    const text = snapshot.version + ' · ' + title + ' · ' + fraction(count, total)
                    return (
                      <button
                        key={bucket}
                        type="button"
                        data-bucket={bucket}
                        title={text}
                        aria-label={text}
                        disabled={!count}
                        onClick={() => show({ snapshot, column, bucket, title })}
                      >
                        <span className="vc-scale">
                          <span style={{ height: (count * 100) / max + '%' }}>
                            <b>{n(count)}</b>
                          </span>
                        </span>
                        <span className="vc-key">{title}</span>
                        <small>{pct(count, total)}</small>
                      </button>
                    )
                  })}
                </div>
              </div>
            </section>
          ))}
        </div>
      </Chart>
      {groups.some((g) => g.items.some((p) => p.bucket === 'other')) && (
        <p className="caption">
          {t(
            'Для каждой версии отдельно выделены 10 самых частых значений. Остальные непустые значения объединены.',
            'Each version shows its 10 most frequent values. Other non-empty values are grouped together.',
          )}
        </p>
      )}
      {panels.some((panel) => panel.result.categories.some((p) => p.truncated)) && (
        <p className="caption">
          {t(
            'У длинных подписей указан номер. Для подсчёта взяты полные значения.',
            'Long labels include their rank. Counts use the full values.',
          )}
        </p>
      )}
      <SpaceGuide values={panels.flatMap((p) => p.result.categories.map((c) => c.value))} />
    </div>
  )
}

export function MissingChart({ panels, show }: GraphProps) {
  const { t, n, pct, fraction } = useNumbers()
  const names = panels[0]!.snapshot.columns
  const title = t('Пустые ячейки', 'Empty cells')
  return (
    <div className="qp-block">
      <Chart
        title={t('Доли пропусков', 'Missing shares')}
        numeric={[2, 3, 4]}
        axis={t(
          'Доля пустых ячеек от всех записей версии. Ячейки с пробелами считаются заполненными.',
          'Share of all records with an empty cell. Cells containing spaces count as filled.',
        )}
        labels={[
          t('Версия', 'Version'),
          t('Столбец', 'Column'),
          title,
          t('Записей', 'Records'),
          t('Доля', 'Share'),
        ]}
        rows={names.flatMap((_, column) =>
          panels.map(({ snapshot, result }) => {
            const count = result.missing[column]!
            return [
              snapshot.version,
              <div className="qp-wrap">{snapshot.columns[column]}</div>,
              count ? (
                <button
                  type="button"
                  className="qp-link"
                  onClick={() => show({ snapshot, column, bucket: 'missing', title })}
                >
                  {n(count)}
                </button>
              ) : (
                n(count)
              ),
              n(result.total),
              pct(count, result.total),
            ]
          }),
        )}
      >
        <div
          className="vc-fields"
          role="region"
          aria-label={t('Пропуски по столбцам', 'Missing by column')}
          tabIndex={0}
        >
          {names.map((_, column) => (
            <div key={column}>
              {panels.map(({ snapshot, result }, side) => {
                const count = result.missing[column]!
                const name = snapshot.version + ' · ' + snapshot.columns[column]
                const text = name + ' · ' + title + ' · ' + fraction(count, result.total)
                const item = (
                  <>
                    <span>{name}</span>
                    <span className="vc-track">
                      <i style={{ width: (100 * count) / result.total + '%' }} />
                    </span>
                    <b>
                      <span>
                        {n(count)} / {n(result.total)}
                      </span>{' '}
                      <span>{pct(count, result.total)}</span>
                    </b>
                  </>
                )
                return count ? (
                  <button
                    type="button"
                    className="vc-line"
                    key={side}
                    title={text}
                    aria-label={text}
                    data-side={side}
                    onClick={() => show({ snapshot, column, bucket: 'missing', title })}
                  >
                    {item}
                  </button>
                ) : (
                  <div className="vc-line" key={side} title={text} data-side={side}>
                    {item}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </Chart>
    </div>
  )
}
