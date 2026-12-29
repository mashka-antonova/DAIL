import { Icon, useDail } from '../../ui.tsx'
import { navigate } from '../../projects/library.ts'
import { openAnalysis } from '../../analysis/open.ts'
import { Dictionary } from '../dictionary/DictionaryEditor.tsx'
import { promptsFor } from './prompts.ts'
import type { ConversationState, Props } from './useConversation.ts'

type EditorProps = Pick<Props, 'data' | 'scope' | 'close'> & { chat: ConversationState }

function Prompts({ prompts, edit }: { prompts: string[]; edit: (question: string) => void }) {
  return (
    <div className="ai-prompts">
      {prompts.map((item) => (
        <button type="button" key={item} onClick={() => edit(item)}>
          {item}
        </button>
      ))}
    </div>
  )
}

export function TableQuestion({ scope, close, chat }: EditorProps) {
  const { t } = useDail()
  const { question, input, edit, report, busy, table } = chat
  const prompts = [
    t('Что означает одна строка?', 'What does one row represent?'),
    ...promptsFor(scope, t),
  ]
  return (
    <>
      <label>
        {t('Вопрос помощнику', 'Question for the assistant')}
        <textarea
          ref={input}
          rows={4}
          maxLength={2000}
          placeholder={t(
            'Например, что означает одна строка?',
            'For example, what does one row represent?',
          )}
          value={question}
          onChange={(e) => edit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              report()
            }
          }}
        />
      </label>
      <button type="button" className="primary" disabled={!question.trim() || busy} onClick={report}>
        {t('Получить отчёт', 'Get report')} <Icon>→</Icon>
      </button>
      <small>
        {t(
          'Я подберу проверки и объясню результаты. Ты увидишь, какие данные получит Codex.',
          'I’ll select checks and explain the results. You can review what data Codex will receive.',
        )}
      </small>
      <Prompts edit={edit} prompts={prompts} />
      <button
        type="button"
        className="link"
        onClick={() => {
          close()
          navigate(table + '/dictionary')
        }}
      >
        {t('Открыть словарь данных', 'Open data dictionary')} <Icon>→</Icon>
      </button>
    </>
  )
}

export function StudyQuestion({ scope, data, close, chat }: EditorProps) {
  const { t } = useDail()
  const {
    question,
    input,
    edit,
    busy,
    table,
    column,
    pick,
    enabled,
    purpose,
    choose,
    local,
    task,
    full,
    prepare,
  } = chat
  return (
    <>
      <Prompts edit={edit} prompts={promptsFor(scope, t)} />
      <label>
        {t('Столбец для вопроса', 'Question column')}
        <select value={column} onChange={(e) => pick(e.target.value)}>
          <option value="">{t('Вся таблица', 'Whole table')}</option>
          {data.columns.map((name, i) => (
            <option key={i} value={'c' + i}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <Dictionary data={data} columnId={column || undefined} />
      <label>
        {t('Вопрос помощнику', 'Question for the assistant')}
        <textarea
          ref={input}
          maxLength={2000}
          value={question}
          rows={3}
          onChange={(e) => edit(e.target.value)}
          placeholder={t('Что хочешь выяснить?', 'What would you like to find out?')}
        />
      </label>
      {enabled && (
        <div className="ai-row">
          <button type="button" aria-pressed={purpose === 'plan'} onClick={() => choose('plan')}>
            {t('Составить план', 'Build a plan')}
          </button>
          <button type="button" aria-pressed={purpose === 'explain'} onClick={() => choose('explain')}>
            {t('Объяснить результат', 'Explain results')}
          </button>
        </div>
      )}
      <div className="ai-row ai-actions">
        <button
          type="button"
          className="outline"
          disabled={busy}
          onClick={() => {
            close()
            openAnalysis(table, question)
          }}
        >
          {t('Перейти к анализу', 'Open analysis')} →
        </button>
        <button className="outline" type="button" disabled={busy} onClick={local}>
          {task ? t('К этапам', 'View steps') : t('Создать план проверки', 'Create check plan')}
        </button>
        {enabled && (
          <button
            className="primary"
            type="button"
            disabled={busy || !question.trim() || !!full}
            onClick={prepare}
          >
            {t('Что увидит помощник', 'What the assistant will see')} →
          </button>
        )}
      </div>
      {!enabled && (
        <small>
          {t(
            'В «Анализе» можно выбрать «Ручной расчёт» или «Пошаговую проверку». Оба режима работают без ИИ.',
            'Open Analysis and choose Manual calculation or Step-by-step check. Both work without AI.',
          )}
        </small>
      )}
    </>
  )
}
