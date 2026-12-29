import { Distribution } from './Distribution.tsx'
import type { ColumnProps } from '../types.ts'
import { useNumbers } from '../Charts.tsx'
import { Facts } from './shared.tsx'

export function Statistics({ run, p, data, rows }: ColumnProps) {
  const { n, t, fraction } = useNumbers()
  const column = p.index
  const s = p.stats
  if (!s) return null
  const show = (category: string, name: string) => () =>
    rows({ column, category }, data.columns[column] + ' · ' + name)
  const outside = t('Потенциальные выбросы', 'Potential outliers')
  const lower = s.lower,
    upper = s.upper
  return (
    <section className="qp-stack">
      <h3>{t('Описательная статистика', 'Descriptive statistics')}</h3>
      <Facts
        items={[
          [t('Наблюдения', 'Observations'), n(s.n), show('numeric', t('Числа', 'Numbers'))],
          [t('Минимум', 'Min'), n(s.min)],
          [t('Максимум', 'Max'), n(s.max)],
          [t('Размах', 'Range'), n(s.range)],
          [t('Среднее', 'Mean'), n(s.mean)],
          [t('Медиана', 'Median'), n(s.median)],
          [t('Мода', 'Mode'), n(s.mode)],
          [t('Дисперсия', 'Variance'), n(s.variance)],
          [t('Стандартное отклонение', 'Standard deviation'), n(s.std)],
          [t('Нижний квартиль (Q1)', 'Lower quartile (Q1)'), n(s.q1)],
          [t('Верхний квартиль (Q3)', 'Upper quartile (Q3)'), n(s.q3)],
          [t('Размах между квартилями', 'Interquartile range'), n(s.iqr)],
          ...([1, 5, 95, 99] as const).map((p): [string, string] => [
            t(p + '-й процентиль', 'Percentile ' + p),
            n(s[`p${p}`]),
          ]),
          [
            t('Нули', 'Zeros'),
            fraction(s.zero, s.n),
            s.zero ? show('zero', t('Нули', 'Zeros')) : undefined,
          ],
          [
            t('Отрицательные', 'Negative'),
            fraction(s.negative, s.n),
            s.negative ? show('negative', t('Отрицательные', 'Negative')) : undefined,
          ],
          [
            outside,
            lower == null || upper == null
              ? t('Не определены', 'Undefined')
              : fraction(s.outliers, s.n),
            s.outliers ? show('outlier', outside) : undefined,
          ],
        ]}
      />
      <details className="qp-info">
        <summary>{t('Как рассчитаны показатели', 'How metrics are calculated')}</summary>
        <p>
          {t(
            'Основа — распознанные числа без пропусков. Дисперсия считается для всей совокупности с делением на число наблюдений. Если несколько значений встречаются одинаково часто, мода — наименьшее из них. Без повторов мода не указана.',
            'Uses parsed numbers excluding missing values. Population variance divides by the observation count. Tied modes use the lowest value. No mode is shown without repeats.',
          )}
        </p>
        <p>
          {t(
            'Для доли p берём позицию (n − 1) × p в отсортированном ряду, начиная с нуля. Между соседними значениями используем линейную интерполяцию. Границы для выбросов',
            'For a proportion p, the zero-based position in sorted data is (n − 1) × p. Intermediate values use linear interpolation. Outlier limits',
          )}{' '}
          · Q1 − {n(run.settings.thresholds.iqr)} × IQR … Q3 + {n(run.settings.thresholds.iqr)} × IQR.
          {t('Размах между квартилями', 'Interquartile range')} IQR = Q3 − Q1.
        </p>
      </details>
      <Distribution
        stats={s}
        open={(bin) =>
          rows(
            { column, bin },
            data.columns[column] + ' · ' + t('Интервал', 'Interval') + ' ' + (bin + 1),
          )
        }
        show={show('outlier', outside)}
      />
    </section>
  )
}
