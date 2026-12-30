import { numberFormats } from '../../analysis/formatNumbers.ts'
import type { Language, T } from '../../core/demo.ts'
import { useDail } from '../../ui.tsx'
import { describeFinding, evidenceLabel, scales, type Finding } from './model.ts'

function context(f: Finding, t: T) {
  switch (f.kind) {
    case 'concentration':
      return t(
        'Взяли 10% крупнейших чисел с округлением количества вниз. Порог — 35% суммы при 30 и более неотрицательных числах. Проверь, имеет ли сумма смысл для этого поля.',
        'We took the largest 10% of values, rounding the count down. A lead needs 35% of the sum and at least 30 nonnegative numbers. Check whether summing this field is meaningful.',
      )
    case 'monthly':
      return t(
        `По полю «${f.dimension}» сравнили два последних соседних месяца. Проверь полноту обоих периодов.`,
        `The last two consecutive months use “${f.dimension}”. Check that both are complete.`,
      )
    case 'tails':
      return t(
        'Границы групп — нижняя и верхняя четверти распределения. Включены все совпадения на границах.',
        'Groups use the lower and upper quartile cutoffs, including all ties at each cutoff.',
      )
    case 'missing':
      return t(
        'Пропуском считается пустое поле или строка из пробелов. В знаменателе все строки группы.',
        'Blank and whitespace-only cells count as missing. All rows in each group form the denominator.',
      )
    case 'share':
      return t(
        'Для каждой группы взяли строки, в которых заполнены оба поля. Показано значение с наиболее заметной разницей.',
        'Only rows with both fields filled are counted. The most notable category gap is shown.',
      )
    case 'average':
      return t(
        'Показаны группы с наибольшим и наименьшим средним среди групп минимум с тремя числами.',
        'The highest and lowest averages are shown among groups with at least three numbers.',
      )
  }
}

function check(f: Finding, lang: Language, t: T) {
  if (f.kind === 'concentration') {
    if (f.withoutMax == null)
      return t('Вся сумма приходится на одну строку.', 'One row accounts for the entire sum.')
    return (
      t(
        'Если убрать максимум, на оставшиеся строки верхней группы придётся ',
        'Removing one maximum leaves the rest of the top group with ',
      ) +
      numberFormats(lang).missingShare(f.withoutMax) +
      t(' суммы.', ' of the sum.')
    )
  }
  if (f.points[0].median !== null) {
    return f.robust
      ? t('Медианы подтверждают направление разницы.', 'Medians agree with the direction of the gap.')
      : t(
          'По медианам вывод меняется. Проверь крайние значения.',
          'Medians tell a different story. Check extreme values.',
        )
  }
  return f.robust
    ? t('Оценки долей хорошо разделены.', 'The estimated shares are well separated.')
    : t(
        'Диапазоны долей пересекаются. Стоит проверить на других данных.',
        'Ranges overlap. Verify with other data.',
      )
}

type Props = {
  finding: Finding
  source: string
  rank: number
  investigate: () => void
}

export function FindingCard({ finding: f, source, rank, investigate }: Props) {
  const {
    state: { lang },
    t,
  } = useDail()
  const fmt = numberFormats(lang)
  const scale = scales(f)
  const share = f.points[0].hits != null
  const sparse = f.points.some((p) => p.size < 10)
  const gap = Math.abs(f.points[0].value - f.points[1].value)
  return (
    <article className="paper tool-card discovery-finding">
      <span className="caption">
        {rank} · {source}
      </span>
      <h3>{describeFinding(f, t)}</h3>
      {f.fraction !== undefined && (
        <p>
          {t('Доля суммы у крупнейших значений', 'Share of the sum for the largest values')} ·{' '}
          <strong>{fmt.missingShare(f.fraction)}</strong>.{' '}
          {t('Ниже — средние по двум группам.', 'The chart compares the two group means.')}
        </p>
      )}
      <div className="discovery-chart">
        {([0, 1] as const).map((i) => {
          const point = f.points[i]
          return (
            <div className="discovery-point" key={i}>
              <b>{evidenceLabel(f, i, lang)}</b>
              <strong>{share ? fmt.missingShare(point.value) : fmt.metric(point.value, true)}</strong>
              <div aria-hidden="true" className="discovery-track">
                <i style={scale.bar(point.value)} />
                <span style={{ left: scale.zero }} />
              </div>
              <span className="caption">
                {point.hits == null
                  ? t('Числовых значений', 'Numeric values') + ' · ' + fmt.integer(point.size)
                  : fmt.integer(point.hits) + t(' из ', ' out of ') + fmt.integer(point.size)}
                {point.median !== null &&
                  t(' · медиана ', ' · median ') + fmt.metric(point.median, true)}
              </span>
            </div>
          )
        })}
      </div>
      <p>
        <b>
          {t('Разница', 'Gap')} ·{' '}
          {share ? fmt.metric(gap * 100, true) + t(' п. п.', ' pp') : fmt.metric(gap, true)}
        </b>{' '}
        {check(f, lang, t)}{' '}
        {sparse &&
          t(
            'В одной из групп меньше десяти наблюдений.',
            'At least one group has fewer than ten observations.',
          )}
      </p>
      <div className="tool-actions">
        <button type="button" className="outline" onClick={investigate}>
          {t('Исследовать с ИИ', 'Investigate with AI')} →
        </button>
        <details className="discovery-method">
          <summary>{t('Как сравнивали', 'How we compared')}</summary>
          <p>{context(f, t)}</p>
          <p>
            {f.kind === 'concentration'
              ? t(
                  'Для второй проверки из числителя и знаменателя убираем одну строку с максимумом. Остальные строки остаются в своих группах.',
                  'The check removes a single maximum from both numerator and denominator, keeping other rows in their original groups.',
                )
              : share
                ? t(
                    'Сравнили диапазоны Уилсона для долей при уровне 95%. Повторы и множество сравнений могут искажать оценку.',
                    'We compared 95% Wilson intervals. Repeated observations and multiple comparisons can affect the estimate.',
                  )
                : t(
                    'Пропуски и нераспознанные числа исключены. Медиана — центральное значение, менее чувствительное к выбросам, чем среднее.',
                    'Missing or unrecognised numbers are excluded. The median is less sensitive to outliers than the average.',
                  )}
          </p>
        </details>
      </div>
    </article>
  )
}
