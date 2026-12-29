import { useDail } from '../../ui.tsx'
import { Message, useLog } from '../../assistant/Ask.tsx'
import type { Dataset } from '../../projects/api.ts'
import { Notice } from '../../projects/shared.tsx'
import type { Entry } from '../types.ts'

// Previous single-table conversations can still be read from manual history.
// New questions always use the project analyst with its own consent and budget.
export function Advisor({ data, entry }: { data: Dataset; entry: Entry }) {
  const { t } = useDail()
  const log = useLog(data, entry.id)
  if (log.error) return <Notice error={log.error} retry={log.refresh} />
  const previous = log.value?.runs.filter((run) => run.purpose === 'explain')
  if (!previous?.length) return null
  return (
    <details className="qa-columns">
      <summary>
        {t('Сохранённые пояснения ИИ', 'Saved AI explanations')} · {previous.length}
      </summary>
      {previous.map((run) => (
        <Message
          key={run.id}
          run={run}
          data={data}
          groupNames={entry.result.groups.map((g) => g.label)}
        />
      ))}
    </details>
  )
}
