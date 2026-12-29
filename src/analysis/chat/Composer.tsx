import type { RefObject } from 'react'
import { useDail } from '../../ui.tsx'
import { QuestionInput, type QuestionEditor } from '../QuestionInput.tsx'
import type { Depth, Message, Table } from '../analyst.ts'
import { DepthChoice } from './DepthChoice.tsx'
import { Sources } from './Relationships.tsx'

type Props = {
  box: RefObject<QuestionEditor | null>
  initial?: string
  latest?: Message
  tables?: Table[]
  depth: Depth
  setDepth: (d: Depth) => void
  busy: boolean
  onDraft: (text: string) => void
  prepare: (text: string) => void
}

export function Composer({
  box,
  initial,
  latest,
  tables,
  depth,
  setDepth,
  busy,
  onDraft,
  prepare,
}: Props) {
  const { t } = useDail()
  const choices = latest
    ? latest.next
    : [
        t('Что означает одна строка?', 'What does each row represent?'),
        t('Какие различия между группами самые заметные?', 'Which groups differ most?'),
        t('Где чаще встречаются пропуски?', 'Where are values most often missing?'),
      ]

  function fill(text: string) {
    box.current?.write(text)
    box.current?.focus()
  }
  return (
    <section className="paper qa-compose va-compose">
      <h2>
        {latest
          ? t('Продолжить диалог', 'Continue conversation')
          : t('Что хочешь узнать из данных?', 'What would you like to know?')}
      </h2>
      <DepthChoice depth={depth} change={setDepth} disabled={busy} />
      <p className="qa-caption">
        {depth === 'quick'
          ? t(
              'Краткий вывод и расчёты по таблицам проекта.',
              'A short answer with calculations across the project.',
            )
          : t(
              'Аналитик проверит несколько объяснений, покажет графики и предложит действия.',
              'The analyst will test alternative explanations, show charts and suggest actions.',
            )}
      </p>

      <QuestionInput
        ref={box}
        initial={initial}
        onDraft={onDraft}
        submit={prepare}
        busy={busy}
        label={t('Вопрос аналитику', 'Question for the analyst')}
        rows={latest ? 2 : 3}
        placeholder={
          latest
            ? t(
                'Уточни вопрос или предложи, что ещё проверить',
                'Ask a follow-up or suggest another check',
              )
            : t(
                'Например, какие группы отличаются сильнее всего и почему?',
                'For example, which groups differ the most and why?',
              )
        }
        hint={t('Отправка в Codex после подтверждения', 'Nothing sent to Codex until you confirm')}
        action={latest ? t('Уточнить', 'Ask follow-up') : t('Получить отчёт', 'Get report')}
      />
      {!!choices.length && (
        <div className="qa-chips">
          {choices.map((q, i) => (
            <button key={i} type="button" disabled={busy} onClick={() => fill(q)}>
              {q}
            </button>
          ))}
        </div>
      )}
      {tables && <Sources tables={tables} label={t('Рабочие таблицы проекта', 'Project tables')} />}
    </section>
  )
}
