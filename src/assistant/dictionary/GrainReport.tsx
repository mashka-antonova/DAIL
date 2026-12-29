import { useDail } from '../../ui.tsx'
import type { Grain } from '../../analysis/grain.ts'
import type { Dataset } from '../../projects/api.ts'

export function GrainReport({
  data,
  grain,
  interpreted,
}: {
  data: Dataset
  grain: Grain
  interpreted: boolean
}) {
  const {
    t,
    state: { lang },
  } = useDail()
  const { ai, keys, pairs, rows, columns, missing, filledPct } = grain
  const names = (ids: string[]) => ids.map((id) => '«' + data.columns[Number(id.slice(1))] + '»')
  const evidence = ai?.evidence ?? grain.evidence
  const n = (value: number) => value.toLocaleString(lang)
  const pct = (value: number) => value.toLocaleString(lang, { maximumFractionDigits: 2 })
  // A rounding boundary must not hide missing values in a very large file.
  const share =
    filledPct == null
      ? '—'
      : (filledPct > 99.99 && missing
          ? '> ' + pct(99.99)
          : filledPct > 0 && filledPct < 0.01
            ? '< ' + pct(0.01)
            : pct(filledPct)) + '%'
  return (
    <section className="dp-grain">
      {!interpreted && (
        <div role="status" className="dp-conclusion">
          <span className="minor">
            {ai ? t('Предположение ИИ', 'AI hypothesis') : t('Предположение DAIL', 'DAIL hypothesis')}
          </span>
          <p lang={ai?.language ?? lang}>{ai?.hypothesis ?? grain.hypothesis[lang]}</p>
          {ai?.limitation && <p lang={ai.language}>{ai.limitation}</p>}
          {!!evidence.length && (
            <p className="caption">
              {t('Поля, на которых основан вывод', 'Fields behind this interpretation')} ·{' '}
              {names(evidence).join(', ')}
            </p>
          )}
        </div>
      )}
      <dl className="dp-metrics">
        <div>
          <dt>{t('Строк', 'Rows')}</dt>
          <dd>{n(rows)}</dd>
        </div>
        <div>
          <dt>{t('Столбцов', 'Columns')}</dt>
          <dd>{n(columns)}</dd>
        </div>
        <div>
          <dt>{t('Пустых ячеек', 'Empty cells')}</dt>
          <dd>{n(missing)}</dd>
        </div>
        <div>
          <dt>{t('Заполнено', 'Filled')}</dt>
          <dd>{share}</dd>
        </div>
      </dl>
      {rows > 1 && (
        <p>
          {keys.length ? (
            <>
              {t(
                'Каждую строку в этой версии отличает',
                'Each row in this version is distinguished by',
              )}{' '}
              <b>{names(keys[0]!).join(' + ')}</b>.{' '}
              {t(
                'Это ещё не подтверждает смысл строки.',
                'This alone does not establish what a row means.',
              )}
            </>
          ) : (
            t(
              'В каждом проверенном поле или сочетании есть пропуски либо повторы.',
              'No tested field or combination was both complete and unique.',
            )
          )}
        </p>
      )}
      <details>
        <summary>{t('Как проверили строки', 'How rows were checked')}</summary>
        <p>
          {t(
            'DAIL проверил все строки. Пустыми считает ячейки без значения или только с пробелами. При сравнении заполненных ячеек учитывает регистр и пробелы.',
            'DAIL checked all rows. Empty and whitespace-only cells count as missing. Other values are compared exactly, including case and spaces.',
          )}
        </p>
        {keys.length > 0 && (
          <p>
            {t('Без пропусков и повторов', 'Complete and unique')} ·{' '}
            {keys.map((ids) => names(ids).join(' + ')).join(', ')}
          </p>
        )}
        {pairs.map((pair) => (
          <p key={pair.columns.join('+')}>
            {names(pair.columns).join(' + ')} · {t('разных сочетаний', 'distinct pairs')}{' '}
            {n(pair.distinct)} {t('из', 'of')} {n(rows)}
          </p>
        ))}
        {ai && (
          <p>
            {t('Локальное предположение', 'Local hypothesis')} · {grain.hypothesis[lang]}
          </p>
        )}
      </details>
    </section>
  )
}
