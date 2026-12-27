import { locale, translate, type Language } from '../core/demo.ts'
import type { Dataset } from '../projects/api.ts'
import { useDail } from '../ui.tsx'
import { groupName } from './Answer.tsx'
import { fieldName } from './fields.tsx'
import type { Ranking } from './types.ts'

// Keep the method and all labels identical in the live report and printed copy.
export function rankingDetails(data: Dataset, ranking: Ranking, lang: Language) {
  const t = translate(lang)
  const n = (value: number) => value.toLocaleString(locale(lang))
  const name = (id: string) => '«' + fieldName(data, id) + '»'
  const { listener, category, group, limit, groups, groupCount, excluded } = ranking
  const method = listener
    ? t('Разных слушателей определяем по полю ', 'Listeners are identified by ') +
      name(listener) +
      t(
        '. Повторные прослушивания одним человеком не увеличивают охват.',
        '. Repeat plays by the same listener do not increase reach.',
      )
    : ranking.basis === 'no_listener'
      ? t(
          'Не удалось определить слушателей. Сравниваем количество записей, поэтому повторы учитываются.',
          'Listeners could not be identified. We compare row counts including repeat plays.',
        )
      : ranking.basis === 'explicit'
        ? t(
            'По твоему запросу считаем каждую строку отдельно, включая повторы.',
            'As requested, each row counts, including repeats.',
          )
        : t(
            'Сравниваем, как часто встречается каждая категория. Каждую строку учитываем один раз.',
            'Ranking by category frequency. Every row counts once.',
          )
  const notes = [
    t('При равенстве сортируем по названию.', 'Ties are sorted by name.'),
    excluded
      ? t('Исключены строки с пропусками в выбранных полях', 'Rows missing a required field excluded') +
        ' · ' +
        n(excluded)
      : '',
    groupCount > groups.length
      ? t('Показано групп ', 'Groups shown ') + n(groups.length) + t(' из ', ' of ') + n(groupCount)
      : '',
    !groups.length
      ? t('Нет строк со всеми нужными значениями.', 'No rows have all required fields.')
      : '',
  ]
  return {
    method,
    title:
      t('Топ-', 'Top ') + n(limit) + ' · ' + name(category) + t(' по группам ', ' by ') + name(group),
    unit: listener ? t('Слушатели', 'Listeners') : t('Строки', 'Rows'),
    notes: notes.filter(Boolean),
    groups: groups.map((group) => ({
      name: groupName(group, 'none', t),
      items: group.items.map((row) => ({ name: groupName(row, 'none', t), count: n(row.count) })),
    })),
  }
}

export function RankedGroups({ data, ranking }: { data: Dataset; ranking: Ranking }) {
  const {
    state: { lang },
  } = useDail()
  const { title, method, groups, unit, notes } = rankingDetails(data, ranking, lang)
  return (
    <section className="qa-ranking">
      <h3>{title}</h3>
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
