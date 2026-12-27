import { locale, translate, type Language, type T } from '../core/demo.ts'
import type { Dataset } from '../projects/api.ts'
import { useDail } from '../ui.tsx'
import { groupName } from './Answer.tsx'
import { fieldName } from './fields.tsx'
import type { Ranking } from './types.ts'

function metric({ listener, measure, basis }: Ranking, name: (id: string) => string, t: T) {
  if (measure)
    return {
      unit: t('Сумма ', 'Sum of ') + name(measure),
      method: t('Складываем значения поля ', 'We add up the values in ') + name(measure) + '.',
    }
  if (listener && basis !== 'reach')
    return {
      unit: t('Уникальные ', 'Distinct ') + name(listener),
      method:
        t(
          'Для каждой позиции учитываем каждое значение поля ',
          'For each item we count each value of ',
        ) +
        name(listener) +
        t(' только один раз в группе.', ' only once per group.'),
    }
  if (listener)
    return {
      unit: t('Слушатели', 'Listeners'),
      method:
        t('Разных слушателей определяем по полю ', 'Listeners are identified by ') +
        name(listener) +
        t(
          '. Повторные прослушивания одним человеком не увеличивают охват.',
          '. Repeat plays by the same listener do not increase reach.',
        ),
    }
  return {
    unit: t('Строки', 'Rows'),
    method:
      basis === 'no_listener'
        ? t(
            'Не удалось определить слушателей. Сравниваем количество записей, поэтому повторы учитываются.',
            'Listeners could not be identified. We compare row counts including repeat plays.',
          )
        : basis === 'explicit'
          ? t(
              'По твоему запросу считаем каждую строку отдельно, включая повторы.',
              'As requested, each row counts, including repeats.',
            )
          : t(
              'Сравниваем, как часто встречается каждая категория. Каждую строку учитываем один раз.',
              'Ranking by category frequency. Every row counts once.',
            ),
  }
}

// Keep the method and all labels identical in the live report and printed copy.
export function rankingDetails(data: Dataset, ranking: Ranking, lang: Language) {
  const t = translate(lang)
  const n = (value: number) => value.toLocaleString(locale(lang))
  const format = new Intl.NumberFormat(locale(lang), { maximumFractionDigits: 12 })
  const name = (id: string) => '«' + fieldName(data, id) + '»'
  const { measure, category, group, limit, groups, groupCount, excluded } = ranking
  const notes = [
    ranking.limitation ?? '',
    ranking.precisionWarning ? t('Часть чисел округлена.', 'Some values are rounded.') : '',
    t('При равенстве сортируем по названию.', 'Ties are sorted by name.'),
    excluded
      ? (measure
          ? t(
              'Исключены строки с пропусками или некорректными числами',
              'Rows with missing or non-numeric values excluded',
            )
          : t(
              'Исключены строки с пропусками в выбранных полях',
              'Rows missing a required field excluded',
            )) +
        ' · ' +
        n(excluded)
      : '',
    groupCount > groups.length
      ? t('Показано групп ', 'Groups shown ') + n(groups.length) + t(' из ', ' of ') + n(groupCount)
      : '',
    !groups.length ? t('Нет подходящих строк для рейтинга.', 'No eligible rows for this ranking.') : '',
  ]
  return {
    ...metric(ranking, name, t),
    explanation: ranking.explanation,
    title:
      t('Топ-', 'Top ') + n(limit) + ' · ' + name(category) + t(' по группам ', ' by ') + name(group),
    notes: notes.filter(Boolean),
    groups: groups.map((group) => ({
      name: groupName(group, 'none', t),
      items: group.items.map((row) => ({
        name: groupName(row, 'none', t),
        count: Number.isSafeInteger(row.count) ? n(row.count || 0) : format.format(row.count),
      })),
    })),
  }
}

export function RankedGroups({ data, ranking }: { data: Dataset; ranking: Ranking }) {
  const {
    state: { lang },
  } = useDail()
  const { title, method, explanation, groups, unit, notes } = rankingDetails(data, ranking, lang)
  return (
    <section className="qa-ranking">
      <h3>{title}</h3>
      {explanation && <p className="qa-rank-reason">{explanation}</p>}
      <p>{method}</p>
      <div className="qa-rank-grid">
        {groups.map((group, i) => (
          <section className="qa-rank-group" key={i}>
            <header>
              <h4>{group.name}</h4>
              <small>{unit}</small>
            </header>
            <ol>
              {group.items.map((row, j) => (
                <li key={j}>
                  <span className="qa-position" aria-hidden="true">
                    {j + 1}
                  </span>
                  <span>{row.name}</span>
                  <b>{row.count}</b>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
      <p className="caption">{notes.join(' ')}</p>
    </section>
  )
}
