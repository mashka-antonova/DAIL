import { numberFormats } from '../../analysis/formatNumbers.ts'
import { useDail } from '../../ui.tsx'
import { display, percent, type Metric, type Result } from './model.ts'

type Props = { metric: Metric; result: Result }

export function Summary({ metric, result }: Props) {
  const {
    t,
    state: { lang },
  } = useDail()
  const { current, previous, delta, relative, precisionWarning } = result
  const { value, delta: change } = display(lang, metric)
  const { integer, cell } = numberFormats(lang)
  const { numerator, denominator } = current
  return (
    <>
      <div className="metric-totals">
        {previous && (
          <div>
            <span className="caption">
              {t('Было', 'Before')} · V{previous.versionId}
            </span>
            <strong>{value(previous.value)}</strong>
            <span className="caption">
              {t('Учтено', 'Included')} {integer(previous.used)} {t('из', 'of')}{' '}
              {integer(previous.rows)}
            </span>
          </div>
        )}
        <div>
          <span className="caption">
            {t('Рабочая версия', 'Working version')} · V{current.versionId}
          </span>
          <strong>{value(current.value)}</strong>
          <span className="caption">
            {t('Учтено', 'Included')} {integer(current.used)} {t('из', 'of')} {integer(current.rows)}
          </span>
        </div>
        {previous && (
          <div>
            <span className="caption">{t('Изменение', 'Change')}</span>
            <strong>{change(delta)}</strong>
            {relative !== null && (
              <span className="caption">
                {relative > 0 ? '+' : ''}
                {numberFormats(lang).metric(relative, true)}% {t('к базе', 'vs baseline')}
              </span>
            )}
          </div>
        )}
      </div>
      {numerator != null && denominator != null && (
        <p className="caption">
          {percent(metric.spec.kind) && '100 × '}
          {cell(numerator)} / {cell(denominator)}
          {denominator === 0 && t(' · деление на ноль невозможно', ' · cannot divide by zero')}
        </p>
      )}
      {current.rows === 0 && (
        <p className="notice">
          {t('После отбора не осталось строк. Проверь условия.', 'No rows match. Check your filters.')}
        </p>
      )}
      {precisionWarning && (
        <p className="notice">
          {t(
            'Некоторые значения показаны приближённо из-за ограничений точности.',
            'Some values are approximate due to numeric precision limits.',
          )}
        </p>
      )}
    </>
  )
}

export function Breakdown({ metric, result }: Props) {
  const {
    t,
    state: { lang },
  } = useDail()
  const { groups, groupCount, groupsLimited, previous, current } = result
  const { value, delta } = display(lang, metric)
  const { integer } = numberFormats(lang)
  if (groupsLimited)
    return (
      <p className="notice">
        {t(
          'Слишком много групп или слишком длинные названия. Выбери другое поле для сравнения. Итог рассчитан по всем подходящим строкам.',
          'Too many groups or excessively long labels. Choose another grouping. Totals include all eligible rows.',
        )}
      </p>
    )
  if (!groups.length) return null
  const width = Math.max(...groups.map((row) => Math.abs((previous ? row.delta : row.value) ?? 0)))
  const biggest = groups[0]!
  return (
    <section className="metric-groups">
      <h3>
        {previous
          ? t('Изменения по группам', 'Changes by group')
          : t('Сравнение групп', 'Group comparison')}
      </h3>
      {previous && biggest.delta !== null && biggest.delta !== 0 && (
        <p>
          {t('Самое большое изменение по модулю', 'Largest absolute change')} ·{' '}
          <strong>
            {biggest.label ?? t('Без группы', 'Unlabelled')} {delta(biggest.delta)}
          </strong>
        </p>
      )}
      {previous && current.leader && previous.leader && current.leader !== previous.leader && (
        <p>
          {t('Сменился лидер', 'Leader changed')} · {previous.leader} → {current.leader}
        </p>
      )}
      <div className="tool-scroll">
        <table>
          <thead>
            <tr>
              <th>{t('Группа', 'Group')}</th>
              {previous && <th className="tool-number">{t('Было', 'Before')}</th>}
              <th className="tool-number">{t('Сейчас', 'Now')}</th>
              {previous && <th className="tool-number">{t('Разница', 'Change')}</th>}
              <th className="tool-number">{t('Учтено строк', 'Rows used')}</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((row, i) => {
              const score = previous ? row.delta : row.value
              return (
                <tr key={i}>
                  <td>
                    <span className="metric-label">{row.label ?? t('Без группы', 'Unlabelled')}</span>
                    {score !== null && width > 0 && (
                      <span
                        className="metric-bar"
                        aria-hidden="true"
                        data-negative={score < 0}
                        style={{ width: (Math.abs(score) / width) * 100 + '%' }}
                      />
                    )}
                  </td>
                  {previous && <td className="tool-number">{value(row.previous)}</td>}
                  <td className="tool-number">{value(row.value)}</td>
                  {previous && <td className="tool-number">{delta(row.delta)}</td>}
                  <td className="tool-number">
                    {previous && integer(row.previousUsed) + ' → '}
                    {integer(row.used)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="caption">
        {previous
          ? t(
              'Полоса показывает размер изменения без учёта знака.',
              'Bar length indicates the magnitude of the change.',
            )
          : t(
              'Полоса показывает величину показателя без учёта знака.',
              'Bar length indicates the magnitude of the metric.',
            )}{' '}
        {groups.length < groupCount &&
          t('Показаны первые 20 групп из ', 'Showing the top 20 groups of ') +
            integer(groupCount) +
            '. '}
        {t('Итог рассчитан по исходным строкам.', 'Totals use the underlying rows.')}
      </p>
    </section>
  )
}
