import { locale, translate, type Language, type T } from '../core/demo.ts'
import type { Dataset } from '../projects/api.ts'
import { useDail } from '../ui.tsx'
import { failure } from '../assistant/Codex.tsx'
import { groupName } from './Answer.tsx'
import { fieldName } from './fields.tsx'
import type { Result } from './types.ts'
import './report.css'

function reason(code: string, t: T) {
  switch (code) {
    case 'withheld':
      return t(
        'DAIL не нашёл итогов, которые можно безопасно передать для анализа.',
        'There were no results that DAIL could safely share for interpretation.',
      )
    case 'unverified':
    case 'invalid_reply':
      return t(
        'DAIL не смог подтвердить вывод ИИ по расчётам.',
        'DAIL could not verify the AI interpretation against the calculations.',
      )
    case 'quota_empty':
      return t('Лимит ChatGPT закончился.', 'Your ChatGPT allowance ran out.')
    case 'quota_unknown':
      return t('Не удалось проверить лимит ChatGPT.', 'Could not verify your ChatGPT allowance.')
    case 'timeout':
      return t('Помощник не успел подготовить вывод.', 'AI interpretation timed out.')
    case 'analysis_busy':
    case 'analysis_failed':
    case 'storage':
    case 'model_unavailable':
      return failure(code, t)
    default:
      return t('Не удалось получить вывод ИИ.', 'Could not get the AI interpretation.')
  }
}

// Keep the app, dictionary and standalone report consistent, including denominators.
export function findings(data: Dataset, result: Result, lang: Language) {
  const t = translate(lang)
  const n = (value: number) => value.toLocaleString(locale(lang))
  const fallback = result.insight?.fallback
  const checks = (result.checks ?? []).map((check) => {
    const { kind, columns, total, matched, distinct } = check
    const names = columns.map((id) => '«' + fieldName(data, id) + '»').join(' + ')
    const of = t(' из ', ' of ')
    if (kind === 'missing_by') {
      const { groupCount, groups, truncated } = check
      const small = groups.filter((g) => g.total < 5)
      const percent = (ratio: number) =>
        ratio.toLocaleString(locale(lang), {
          style: 'percent',
          maximumFractionDigits: ratio > 0 && (ratio < 0.0001 || ratio > 0.9999) ? 6 : 2,
        })
      const partial = groups.length < groupCount || truncated
      return {
        title:
          t('Доля пропусков в «', 'Missing share for “') +
          fieldName(data, columns[0]) +
          t('» по группам «', '” by “') +
          fieldName(data, columns[1]) +
          t('»', '”'),
        value: total ? percent(matched / total) : '—',
        detail: t('По всей таблице', 'Across all rows') + ' · ' + n(matched) + of + n(total),
        table: {
          headers: [fieldName(data, columns[1]), t('Пропуски', 'Missing'), t('Доля', 'Share')],
          rows: [...groups.filter((g) => g.total >= 5), ...small].map((g) => ({
            label: groupName(g, 'none', t),
            count: n(g.missing) + of + n(g.total),
            share: percent(g.pct / 100),
            small: g.total < 5 ? t('Мало записей', 'Small sample') : '',
          })),
          note: [
            t('Доля рассчитана внутри каждой группы.', 'Shares are calculated within each group.'),
            small.length
              ? t(
                  'В конце показаны группы, где меньше пяти записей. По ним трудно сделать надёжный вывод.',
                  'Groups with fewer than five records are listed last. Their shares can be unreliable.',
                )
              : '',
            partial
              ? t('Показано групп ', 'Groups shown ') + n(groups.length) + of + n(groupCount)
              : '',
          ]
            .filter(Boolean)
            .join(' '),
        },
      }
    }
    if (kind === 'duplicates')
      return {
        title: t('Полные повторы строк', 'Exact duplicate rows'),
        value: n(matched) + of + n(total),
        detail:
          t('Сверх первого вхождения. Разных строк', 'After the first occurrence. Distinct rows') +
          ' · ' +
          n(distinct!),
      }
    if (kind === 'coverage')
      return {
        title: t('Пропуски в ', 'Missing values in ') + names,
        value: n(matched) + of + n(total),
        detail: t('Заполнено', 'Filled') + ' · ' + n(total - matched),
      }
    return {
      title:
        (columns.length === 1
          ? t('Разных значений', 'Distinct values')
          : t('Разных сочетаний', 'Distinct combinations')) +
        ' · ' +
        names,
      value: n(distinct!) + of + n(matched),
      detail:
        t('Строк без пропусков в выбранных полях', 'Rows with all selected fields filled') +
        ' · ' +
        n(matched) +
        of +
        n(total),
    }
  })
  return {
    checks,
    warning: fallback
      ? reason(fallback, t) + t(' Расчёты сохранены.', ' Calculations were saved.')
      : '',
    title: t('Ответ помощника', 'Assistant’s answer'),
    basis: t('На чём основан ответ', 'Evidence for this answer'),
    checked: t('Что проверил DAIL', 'Checks by DAIL'),
    why: t('Зачем понадобился дополнительный анализ', 'Why the assistant went further'),
    additional: t('Дополнительная проверка', 'Additional check'),
    additionalStep: t('Дополнительный расчёт', 'Additional calculation'),
  }
}

export function Findings({ data, result }: { data: Dataset; result: Result }) {
  const {
    state: { lang },
  } = useDail()
  const { checks, warning, title, basis, checked, why, additional } = findings(data, result, lang)
  const { insight, deepening } = result
  return (
    <>
      {warning ? (
        <p role="status" className="qa-note qa-fallback">
          {warning}
        </p>
      ) : (
        insight?.answer && (
          <section className="qa-insight" aria-label={title}>
            <strong className="minor">{title}</strong>
            <p className="qa-insight-answer">{insight.answer}</p>
            {insight.limitation && <p className="caption">{insight.limitation}</p>}
            {!!insight.evidence.length && (
              <details>
                <summary>{basis}</summary>
                <ul className="qa-evidence">
                  {insight.evidence.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        )
      )}
      {deepening && (
        <section className="qa-deepening">
          <strong className="minor">{why}</strong>
          <p>{deepening.reason}</p>
        </section>
      )}
      {!!checks.length && (
        <section>
          <strong className="minor">{checked}</strong>
          <dl className="qa-checks">
            {checks.map(({ title, value, detail, table }, i) => (
              <div key={i}>
                <dt>
                  {deepening && i >= deepening.fromCheck && (
                    <small className="qa-additional">{additional}</small>
                  )}
                  {title}
                </dt>
                <dd>
                  <b>{value}</b>
                  <small>{detail}</small>
                </dd>
                {table && (
                  <dd className="qa-missing-by">
                    <table aria-label={title}>
                      <thead>
                        <tr>
                          {table.headers.map((header, j) => (
                            <th key={j} scope="col">
                              {header}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {table.rows.map((row, j) => (
                          <tr key={j}>
                            <th scope="row">
                              {row.label}
                              {row.small && <small>{row.small}</small>}
                            </th>
                            <td>{row.count}</td>
                            <td>
                              <b>{row.share}</b>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <small>{table.note}</small>
                  </dd>
                )}
              </div>
            ))}
          </dl>
        </section>
      )}
    </>
  )
}
