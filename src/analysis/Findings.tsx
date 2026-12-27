import { locale, translate, type Language, type T } from '../core/demo.ts'
import type { Dataset } from '../projects/api.ts'
import { useDail } from '../ui.tsx'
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
    default:
      return t('Не удалось получить вывод ИИ.', 'Could not get the AI interpretation.')
  }
}

// Keep the app, dictionary and standalone report consistent, including denominators.
export function findings(data: Dataset, result: Result, lang: Language) {
  const t = translate(lang)
  const n = (value: number) => value.toLocaleString(locale(lang))
  const fallback = result.insight?.fallback
  const checks = (result.checks ?? []).map(({ kind, columns, total, matched, distinct }) => {
    const names = columns.map((id) => '«' + fieldName(data, id) + '»').join(' + ')
    const of = t(' из ', ' of ')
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
  }
}

export function Findings({ data, result }: { data: Dataset; result: Result }) {
  const {
    state: { lang },
  } = useDail()
  const { checks, warning, title, basis, checked } = findings(data, result, lang)
  const { insight } = result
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
      {!!checks.length && (
        <section>
          <strong className="minor">{checked}</strong>
          <dl className="qa-checks">
            {checks.map(({ title, value, detail }, i) => (
              <div key={i}>
                <dt>{title}</dt>
                <dd>
                  <b>{value}</b>
                  <small>{detail}</small>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </>
  )
}
