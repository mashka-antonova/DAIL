import { useDail } from '../../ui.tsx'
import { display, type Metric, type Result } from './model.ts'

export function Drivers({ metric, result }: { metric: Metric; result: Result }) {
  const {
    t,
    state: { lang },
  } = useDail()
  const effects = result.drivers
  if (!effects || result.precisionWarning) return null
  const { delta } = display(lang, metric)
  const total = 'volume' in effects
  const parts = total
    ? [
        [t('Изменение числа учтённых строк', 'Included row count'), delta(effects.volume)],
        [t('Изменение среднего на строку', 'Average per row'), delta(effects.average)],
      ]
    : [
        [t('Изменения внутри групп', 'Within groups'), delta(effects.within)],
        [t('Изменение состава', 'Change in mix'), delta(effects.mix)],
      ]
  return (
    <section className="metric-rule metric-drivers">
      <h3>{t('Из чего сложилась разница', 'What makes up the change')}</h3>
      {parts.map(([name, value]) => (
        <div className="grid-heading" key={name}>
          <span>{name}</span>
          <b>{value}</b>
        </div>
      ))}
      <p className="caption">
        {total
          ? t(
              'Сначала меняем число строк при прежнем среднем, затем само среднее. Это арифметика изменения. Причины требуют отдельной проверки.',
              'First change the row count at the original average, then the average. This explains the arithmetic. Causes need a separate check.',
            )
          : t(
              'Сначала применяем новые показатели групп к прежним весам, затем меняем веса. Вклад зависит от выбранной базы сравнения.',
              'First use new group values with old weights, then change the weights. Contributions depend on the baseline.',
            )}
      </p>
    </section>
  )
}
