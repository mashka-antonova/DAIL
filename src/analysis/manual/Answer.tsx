import { useState, type ReactNode } from 'react'
import type { Dataset } from '../../projects/api.ts'
import { useDail, Icon } from '../../ui.tsx'
import { opLabel, type Entry } from '../types.ts'
import { Records, Drilldown } from './Records.tsx'
import { Breakdown } from './Breakdown.tsx'
import { answerDetails, field } from './answerDetails.ts'

export type AnswerProps = {
  data: Dataset
  entry: Entry
  path: string
  step?: number
  children?: ReactNode
}

function Method({ entry, data }: Pick<AnswerProps, 'entry' | 'data'>) {
  const { t } = useDail()
  const { result: r, spec } = entry
  const ids = new Set([spec.measure, spec.group, ...spec.filters.map((f) => f.column)])
  return (
    <details className="qa-method">
      <summary>{t('Как посчитано', 'How it was calculated')}</summary>
      <p>
        {data.name} · {data.version} ·{' '}
        {t('Каждая строка учитывается отдельно.', 'Each row is considered separately.')}{' '}
        {spec.metric === 'distinct' &&
          t(
            'Разные непустые значения подсчитаны отдельно в каждой группе и во всей выборке.',
            'Distinct nonempty values are counted separately for each group and for the full selection.',
          )}
        {spec.metric === 'avg' &&
          t(
            'Сумму чисел делим на количество распознанных чисел.',
            'The sum is divided by the number of valid numeric values.',
          )}
        {spec.metric === 'median' &&
          t(
            'Числа упорядочиваем и берём значение посередине. Если чисел чётное количество, берём среднее двух центральных.',
            'We sort the numbers and take the middle value. For an even count, we average the two middle values.',
          )}
        {r.groupCount > r.groups.length &&
          t(
            ' Итог по выборке учитывает и группы за пределами графика.',
            ' The overall value includes groups outside the chart.',
          )}
      </p>
      <p>
        {t(
          'SQL — запрос, который DAIL выполнил на компьютере.',
          'SQL is the query DAIL ran on your computer.',
        )}{' '}
        {t('В запросе src обозначает таблицу.', 'Here src refers to the table.')}{' '}
        {Array.from(ids)
          .filter(Boolean)
          .map((id) => id + ' → ' + field(data, id))
          .join(' · ')}
      </p>
      <pre tabIndex={0}>{r.sql}</pre>
      {r.params.length > 0 && (
        <>
          <b>{t('Параметры запроса', 'Query parameters')}</b>
          <pre tabIndex={0}>{JSON.stringify(r.params, null, 2)}</pre>
        </>
      )}
    </details>
  )
}

export function Answer(props: AnswerProps) {
  return <AnswerBody key={props.entry.id} {...props} />
}

function AnswerBody(props: AnswerProps) {
  const { data, entry } = props
  const { spec, result: r } = entry
  const { state, t } = useDail()
  const [bucket, open] = useState<number | null>()
  const { n, summary, total, title, scope } = answerDetails(data, entry, state.lang, t)
  const rows = spec.metric === 'rows'
  return (
    <section className="qa-answer" aria-label={t('Ответ по данным', 'Answer from your data')}>
      <div className={total.length > 10 ? 'qa-top qa-top-wide' : 'qa-top'}>
        <div>
          <span className="qa-title">{title}</span>
          <strong
            className="qa-total"
            style={total.length > 10 ? { fontSize: `min(46px, ${160 / total.length}cqw)` } : undefined}
          >
            {total}
          </strong>
        </div>
        <div className="qa-summary">
          {summary && <p>{summary}</p>}
          {scope && <span className="caption">{scope}</span>}
        </div>
      </div>
      {!!spec.filters.length && (
        <div className="qa-filters">
          {spec.filters.map((f, i) => (
            <span key={i}>
              {field(data, f.column)} {opLabel(f.op, t)}{' '}
              {f.op !== 'empty' && f.op !== 'filled' && '«' + f.value + '»'}
            </span>
          ))}
        </div>
      )}
      {(!!r.missing || !!r.invalid || !!r.invalidDates || r.precisionWarning) && (
        <div className="qa-warning">
          {(!!r.missing || !!r.invalid) && (
            <p>
              {t('Не вошли в расчёт', 'Excluded from the calculation')} · {t('пропуски', 'missing')}{' '}
              {n(r.missing)}
              {r.invalid
                ? ' · ' + t('не удалось прочитать как число', 'not numeric') + ' ' + n(r.invalid)
                : ''}
              .
            </p>
          )}
          {!!r.invalidDates && (
            <p>
              {t('В группе «Без даты»', 'In the “No valid date” group')} ·{' '}
              {t('пустые даты', 'empty dates')} {n(r.missingDates)} ·{' '}
              {t('не распознано', 'unrecognized')} {n(r.invalidDates - r.missingDates)}.{' '}
              {t('Эти записи остаются в выборке.', 'These records remain in the selection.')}
            </p>
          )}
          {r.precisionWarning && (
            <p>
              {t(
                'Часть чисел показана с округлением. Для точных значений сверь исходные записи.',
                'Some numbers are rounded. Check the original records for exact values.',
              )}
            </p>
          )}
        </div>
      )}
      {props.children}
      {r.groups.length > 0 && <Breakdown data={data} entry={entry} open={open} n={n} />}
      {r.matched > 0 &&
        (rows ? (
          <Records {...props} />
        ) : (
          <button className="outline qa-open" type="button" onClick={() => open(null)}>
            {t('Показать записи', 'Show records')} <Icon>↗</Icon>
          </button>
        ))}
      <Method data={data} entry={entry} />
      {bucket !== undefined && <Drilldown {...props} close={() => open(undefined)} bucket={bucket} />}
    </section>
  )
}
