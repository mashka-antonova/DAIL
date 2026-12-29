import { useDail } from '../../ui.tsx'
import { when, type Dataset } from '../../projects/api.ts'
import { navigate } from '../../projects/library.ts'
import { preferAssistant, openAnalysis } from '../open.ts'
import type { Draft, Spec } from '../types.ts'
import { isCalculation } from './fields.ts'
import { Advisor } from './Advisor.tsx'
import { Report } from './Report.tsx'

type Props = {
  entry: Draft
  data: Dataset
  path: string
  table: string
  previous?: { id: string; question: string }
  link: (id: string) => string
  busy: boolean
  choose: (spec: Spec) => void
  followUp: () => void
}

export function Question({ entry, data, path, table, previous, link, busy, choose, followUp }: Props) {
  const { t, state } = useDail()
  const loaded = entry.result
  const hasCalculation = isCalculation(loaded)
  return (
    <article className="paper qa-card">
      <div className="qa-actions">
        <span className="minor">
          {data.version} ·{' '}
          {loaded
            ? loaded.ranking && loaded.ranking.basis !== 'model'
              ? t('Рейтинг на компьютере', 'Local ranking')
              : loaded.runId
                ? t('Отчёт с ИИ', 'Assisted report')
                : t('Отчёт', 'Report')
            : t('Вопрос', 'Question')}
        </span>
        <span className="qa-fill" />
        <span className="caption">{when(entry.time, state.lang)}</span>
      </div>
      {previous && (
        <button type="button" className="link qa-parent" onClick={() => navigate(link(previous.id))}>
          ← {previous.question}
        </button>
      )}
      <h2 className="qa-question">{entry.question}</h2>
      {!loaded && /^\s*(почему|из-за чего|why\b)/i.test(entry.question) && (
        <p>
          {t(
            'Для начала сравни показатель по периодам или группам. Разница подскажет, где искать причину, но сама по себе её не докажет.',
            'Compare periods or groups first. Differences suggest where to look but do not establish the cause.',
          )}
        </p>
      )}
      {loaded && (
        <>
          <Report data={data} entry={{ ...entry, result: loaded }} path={path} />
          {hasCalculation && <Advisor data={data} entry={{ ...entry, result: loaded }} />}
          <div className="qa-actions">
            {hasCalculation && (
              <button
                type="button"
                className="outline"
                disabled={busy}
                onClick={() => choose(entry.spec)}
              >
                {t('Изменить расчёт', 'Adjust calculation')}
              </button>
            )}
            <button type="button" className="link" onClick={followUp}>
              {t('Уточнить вопрос', 'Ask a follow-up')} ↓
            </button>
          </div>
        </>
      )}
      {!loaded && (
        <button
          className="link"
          type="button"
          onClick={() => {
            preferAssistant(true)
            openAnalysis(table, entry.question)
          }}
        >
          {t('Разобрать вопрос с помощником', 'Ask the assistant to investigate')}
        </button>
      )}
    </article>
  )
}
