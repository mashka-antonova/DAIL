import type { T } from '../../core/demo.ts'
import { number } from '../../projects/api.ts'
import { useDail } from '../../ui.tsx'
import type { Scope } from '../routes.ts'
import { Examples } from './Examples.tsx'
import { display, type Metric, type Result, type Scenario } from './model.ts'

export function scenarioName(kind: Scenario['kind'], metric: Metric, t: T) {
  if (kind === 'alternative') {
    switch (metric.spec.kind) {
      case 'share':
        return t('Считать пропуски несовпадениями', 'Include blanks as non-matches')
      case 'distinct':
        return t('Убрать пробелы по краям значений', 'Trim surrounding spaces in values')
      case 'avg':
        return t('Заменить среднее медианой', 'Use the median instead of the mean')
      case 'ratio':
        return t(
          'Усреднить проценты строк с ненулевой базой',
          'Average row percentages with nonzero bases',
        )
      default:
        return ''
    }
  }
  return {
    deduplicate: t(
      'Оставить по одной полностью совпадающей строке',
      'Keep one copy of each identical row',
    ),
    trim: t('Убрать пробелы по краям названий групп', 'Trim surrounding spaces in group names'),
    fillZero: t('Подставить ноль вместо пропусков', 'Replace missing values with zero'),
    fillMedian: t(
      'Подставить общую медиану после отбора',
      'Fill gaps with the overall median after filtering',
    ),
    knownGroups: t('Исключить строки без группы', 'Exclude unlabelled rows'),
    dropMax:
      metric.spec.kind === 'ratio'
        ? t(
            'Убрать одну строку с наибольшим по модулю числителем',
            'Exclude one row with the largest absolute numerator',
          )
        : t('Убрать одно наибольшее по модулю значение', 'Exclude one largest absolute value'),
  }[kind]
}

export function Scenarios({
  metric,
  result,
  quality,
  ...scope
}: Scope & { metric: Metric; result: Result; quality: boolean }) {
  const {
    t,
    state: { lang },
  } = useDail()
  const { value, delta } = display(lang, metric)
  const { current } = result
  const tests = result.tests.filter(
    (test) =>
      !quality ||
      (test.kind !== 'dropMax' &&
        (test.kind !== 'alternative' || ['share', 'distinct'].includes(metric.spec.kind))),
  )
  const flips = tests.filter((test) => test.leaderChanged || test.tie !== current.tie)
  const comparable = tests.filter((test) => test.affected > 0 && test.delta !== null)
  const strongest = [...comparable].sort((a, b) => Math.abs(b.delta!) - Math.abs(a.delta!))[0]
  return (
    <>
      <div className="metric-rule">
        <h3>
          {quality
            ? t('Что влияет на показатель', 'What affects this metric')
            : t('Устойчивость результата', 'Result robustness')}
        </h3>
        {flips.length > 0 && (
          <p>
            <b>{t('Первое место меняется', 'The leader changes')}</b> ·{' '}
            {flips.map((test) => scenarioName(test.kind, metric, t)).join(' · ')}
          </p>
        )}
        {strongest && strongest.delta !== 0 ? (
          <p>
            {t('Самое большое отклонение', 'Largest deviation')} ·{' '}
            <strong>{delta(strongest.delta)}</strong> · {scenarioName(strongest.kind, metric, t)}
          </p>
        ) : (
          <p>
            {comparable.length
              ? t(
                  'В сопоставимых сценариях итог сохранился.',
                  'The total holds in comparable scenarios.',
                )
              : t(
                  'Нет подходящих изменений для сравнения итогов.',
                  'No applicable changes for comparing totals.',
                )}
          </p>
        )}
        <p className="caption">
          {t(
            'Каждый вариант проверен отдельно на копии расчёта. Совпадение строк само по себе не доказывает ошибку.',
            'Each scenario is tested independently. Identical rows alone do not prove an error.',
          )}
        </p>
      </div>
      {current.missing > 0 && (metric.spec.subtract.length > 0 || metric.spec.kind === 'ratio') && (
        <p className="caption">
          {t(
            'В формуле несколько столбцов. В расчёт вошли строки, где все нужные числа заполнены. В таких формулах пропуски не заменяем автоматически.',
            'This formula needs several columns. Only complete numeric rows are included. Missing inputs are not filled automatically for these formulas.',
          )}
        </p>
      )}
      <div className="metric-problems">
        <div>
          <b>
            {t('Пропуски в формуле', 'Missing inputs')} · {number(current.missing, lang)}
          </b>
          <Examples {...scope} examples={current.missingExamples} />
        </div>
        <div>
          <b>
            {t('Некорректные значения', 'Invalid inputs')} · {number(current.invalid, lang)}
          </b>
          <Examples {...scope} examples={current.invalidExamples} />
        </div>
      </div>
      {current.leader && (
        <p>
          {t('Лидер по исходной формуле', 'Original leader')} · <b>{current.leader}</b>
        </p>
      )}
      {current.tie && (
        <p>{t('Первое место делят несколько групп.', 'Several groups share first place.')}</p>
      )}
      {tests.map((test) => (
        <details className="metric-test" key={test.kind}>
          <summary>
            <span>{scenarioName(test.kind, metric, t)}</span>{' '}
            <b>
              {value(test.value)} · {delta(test.delta)}
            </b>
          </summary>
          <p>
            {t('Затронуто строк', 'Rows involved')} · {number(test.affected, lang)}
          </p>
          {metric.spec.groupBy && (
            <p>
              {test.tie
                ? t('Несколько лидеров', 'Tied leaders')
                : test.leader
                  ? t('Лидер', 'Leader') + ' · ' + test.leader
                  : t('Лидер не определён', 'No leader available')}
            </p>
          )}
          <Examples {...scope} examples={test.examples} />
        </details>
      ))}
    </>
  )
}
