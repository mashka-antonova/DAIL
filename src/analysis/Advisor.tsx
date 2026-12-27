import { useState } from 'react'
import { useDail } from '../ui.tsx'
import { baseFor, Message, useLog } from '../assistant/Ask.tsx'
import { ContextForm, type SendBody } from '../assistant/Context.tsx'
import { Consent, running, useConfig } from '../assistant/Codex.tsx'
import { post, problem, type Dataset, type Issue } from '../projects/api.ts'
import { Notice } from '../projects/shared.tsx'
import type { Entry } from './types.ts'

export function Advisor({ data, entry }: { data: Dataset; entry: Entry }) {
  const { library, t } = useDail()
  const base = baseFor(library.id!, data)
  const log = useLog(data, entry.id)
  const config = useConfig()
  const [form, show] = useState(false)
  const [question, write] = useState(
    t(
      'Что видно из расчёта и что стоит проверить дальше?',
      'What does this calculation show and what should I check next?',
    ),
  )
  const [busy, work] = useState(false)
  const [error, warn] = useState<Issue>()
  const latest = log.value?.runs.at(-1)
  const full = log.value && log.value.used >= log.value.limit
  async function act(path: string, body: object, after?: () => void) {
    if (busy) return
    work(true)
    warn(undefined)
    try {
      await post(base + path, body)
      after?.()
      log.refresh()
    } catch (e) {
      warn(problem(e))
    } finally {
      work(false)
    }
  }
  const send = (b: SendBody) => void act('/agent-runs', b, () => show(false))
  const active = running(latest)
  return (
    <section className="qa-advisor">
      <div className="qa-actions">
        <button type="button" className="ai-ask" aria-expanded={form} onClick={() => show(!form)}>
          ✧ {t('Обсудить ответ с ИИ', 'Discuss with AI')}
        </button>
        {log.value && (form || log.value.used > 0) && (
          <small>
            {t('Обращения к ИИ', 'AI calls')} · {log.value.used} / {log.value.limit}
          </small>
        )}
      </div>
      {log.error && <Notice error={log.error} retry={log.refresh} />}
      {log.value?.runs
        .filter((r) => r.purpose === 'explain')
        .map((r) => (
          <Message
            key={r.id}
            run={r}
            data={data}
            groupNames={entry.result.groups.map((g) => g.label)}
            onClarify={
              r.stale || full
                ? undefined
                : () => {
                    write(r.question + '\n')
                    show(true)
                  }
            }
          />
        ))}
      {error && <Notice error={error} />}
      {active && latest ? (
        <button
          className="outline"
          disabled={busy}
          onClick={() => void act('/agent-runs/' + latest.id + '/stop', {})}
        >
          {t('Остановить запрос', 'Stop request')}
        </button>
      ) : (
        form && (
          <div className="qa-ai-body">
            <Consent config={config} />
            {!!entry.result.report?.more.length && (
              <p className="caption">
                {t(
                  'Можно передать итог основного расчёта. Дополнительные показатели остаются на компьютере.',
                  'Only the main calculation can be shared. Additional measures stay on this computer.',
                )}
              </p>
            )}
            {!config.value?.enabled && (
              <p>
                {t('Расчёты на компьютере доступны и без ИИ.', 'You can calculate locally without AI.')}
              </p>
            )}
            {config.value?.enabled &&
              (full ? (
                <div className="qa-actions">
                  <span>
                    {t(
                      'Лимит обращений по этому вопросу исчерпан',
                      'No more AI calls for this question',
                    )}
                  </span>
                  <button
                    type="button"
                    className="outline"
                    disabled={busy}
                    onClick={() => void act('/investigations/' + entry.id + '/extend', {})}
                  >
                    {t('Разрешить ещё одно обращение', 'Allow one more call')}
                  </button>
                </div>
              ) : (
                <ContextForm
                  data={data}
                  taskId={entry.id}
                  question={question}
                  onQuestion={write}
                  section="analysis"
                  purpose="explain"
                  busy={busy}
                  onCancel={() => show(false)}
                  onSend={send}
                />
              ))}
            {(!config.value?.enabled || full) && (
              <button type="button" className="link" onClick={() => show(false)}>
                {t('Продолжить вручную', 'Continue manually')}
              </button>
            )}
          </div>
        )
      )}
    </section>
  )
}
