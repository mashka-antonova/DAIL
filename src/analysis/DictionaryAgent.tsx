import { useEffect, useState } from 'react'
import { useDail } from '../ui.tsx'
import { get, post, problem, type Dataset, type Issue } from '../projects/api.ts'
import { useResource } from '../projects/library.ts'
import { Notice } from '../projects/shared.tsx'
import { baseFor } from '../assistant/Ask.tsx'
import type { Grain } from './grain.ts'
import type { Draft } from './types.ts'
import { requestId } from './open.ts'
import { AgentReview } from './AgentReview.tsx'

export function DictionaryAgent({
  data,
  onResult,
}: {
  data: Dataset
  onResult: (grain: Grain) => void
}) {
  const { library, t } = useDail()
  const path = baseFor(library.id!, data) + '/questions'
  const saved = useResource<Draft | null>(path + '/dictionary', (s) => get(path + '/dictionary', s))
  const [draft, set] = useState<Draft>()
  const [error, warn] = useState<Issue>()
  const [busy, wait] = useState('')
  const [fresh, store] = useState<Draft>()
  const answer = fresh ?? saved.value
  useEffect(() => {
    if (answer?.result?.grain) onResult(answer.result.grain)
  }, [answer, onResult])
  function done(entry: Draft) {
    store(entry)
    set(undefined)
    warn(undefined)
  }
  async function start(mode: 'dictionary' | 'dictionary_ai') {
    if (busy) return
    const id = requestId()
    wait(id)
    warn(undefined)
    try {
      const answer = await post<Draft>(path, {
        epoch: data.epoch,
        requestId: id,
        mode,
        question: t(
          'Что описывает одна строка таблицы и что означают её поля?',
          'What does one row represent and what does each field mean?',
        ),
      })
      if (answer.result) done(answer)
      else set(answer)
    } catch (e) {
      warn(problem(e))
    } finally {
      wait('')
    }
  }
  return (
    <div className="qa-agent-start">
      {draft ? (
        <AgentReview data={data} draft={draft} onResult={done} onEdit={() => set(undefined)} />
      ) : busy ? (
        <div className="qa-actions" role="status">
          {t('Изучаю структуру…', 'Checking structure…')}
          <button
            className="outline"
            type="button"
            onClick={() => void post(path + '/' + busy + '/stop', {}).catch((e) => warn(problem(e)))}
          >
            {t('Остановить', 'Stop')}
          </button>
        </div>
      ) : (
        <div className="qa-actions">
          <button type="button" className="primary" onClick={() => void start('dictionary_ai')}>
            {t('Описать с ИИ', 'Describe with AI')}
          </button>
          <button type="button" className="outline" onClick={() => void start('dictionary')}>
            {t('Изучить на компьютере', 'Analyze locally')}
          </button>
        </div>
      )}
      {(error || saved.error) && <Notice error={error ?? saved.error!} />}
    </div>
  )
}
