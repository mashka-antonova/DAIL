import { useState } from 'react'
import { useDail } from '../ui.tsx'
import { baseFor, Message, useLog } from '../assistant/Ask.tsx'
import { ContextForm, type SendBody } from '../assistant/Context.tsx'
import { Consent, running, useConfig } from '../assistant/Codex.tsx'
import { post, problem, type Dataset, type Issue } from '../projects/api.ts'
import { Notice } from '../projects/shared.tsx'
import type { Draft, Spec } from './types.ts'
import { describe } from './fields.tsx'

export function Advisor({
  data,
  entry,
  edit,
  initial,
}: {
  data: Dataset
  entry: Draft
  edit: (s: Spec) => void
  initial: boolean
}) {
  const { library, t } = useDail()
  const base = baseFor(library.id!, data)
  const log = useLog(data, entry.id)
  const config = useConfig()
  const [form, show] = useState(initial)
  const [question, write] = useState(
    entry.result
      ? t(
          'Что видно из расчёта и что стоит проверить дальше?',
          'What does this calculation show and what should I check next?',
        )
      : entry.question,
  )
  const [busy, work] = useState(false)
  const [error, warn] = useState<Issue>()
  const latest = log.value?.runs.at(-1)
  const full = log.value && log.value.used >= log.value.limit
  const purpose = entry.result ? 'explain' : 'query'
  const anonymous =
    !entry.result && !entry.reason && !entry.spec.filters.length
      ? describe(
          { ...data, columns: data.columns.map((_, i) => 'column_' + String(i + 1).padStart(2, '0')) },
          entry.spec,
          t,
        )
      : null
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
          ✧{' '}
          {entry.result
            ? t('Обсудить ответ с ИИ', 'Discuss with AI')
            : t('Подобрать расчёт с ИИ', 'Ask AI for a calculation')}
        </button>
        {log.value && (form || log.value.used > 0) && (
          <small>
            {t('Обращения к ИИ', 'AI calls')} · {log.value.used} / {log.value.limit}
          </small>
        )}
      </div>
      {log.error && <Notice error={log.error} retry={log.refresh} />}
      {log.value?.runs.map((r) => {
        const proposal = r.reply?.query
        return (
          <div key={r.id}>
            <Message
              run={r}
              data={data}
              groupNames={entry.result?.groups.map((g) => g.label)}
              onClarify={
                r.stale || full
                  ? undefined
                  : () => {
                      write(r.question + '\n')
                      show(true)
                    }
              }
            />
            {proposal && (
              <div className="qa-suggestion">
                <b>{t('Предложенный расчёт', 'Proposed calculation')}</b>
                <p>{describe(data, proposal, t)}</p>
                {!r.stale && r.decision !== 'rejected' && !entry.result && (
                  <div className="qa-actions">
                    <button
                      type="button"
                      className="outline"
                      disabled={busy || active}
                      onClick={() =>
                        r.decision
                          ? edit(proposal)
                          : void act('/agent-runs/' + r.id + '/decision', { accept: true }, () =>
                              edit(proposal),
                            )
                      }
                    >
                      {t('Проверить параметры', 'Review settings')} →
                    </button>
                    {!r.decision && (
                      <button
                        type="button"
                        className="link"
                        disabled={busy || active}
                        onClick={() => void act('/agent-runs/' + r.id + '/decision', { accept: false })}
                      >
                        {t('Отклонить', 'Decline')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )
      })}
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
            {config.value?.enabled && !full && anonymous && question !== anonymous && (
              <div className="qa-actions">
                <button type="button" className="link" onClick={() => write(anonymous)}>
                  {t('Подставить описание с метками столбцов', 'Use calculation with field aliases')}
                </button>
                <span className="caption">{anonymous}</span>
              </div>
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
                  purpose={purpose}
                  busy={busy}
                  onCancel={() => show(false)}
                  onSend={send}
                />
              ))}
            {(!config.value?.enabled || full) && (
              <button
                type="button"
                className="link"
                onClick={() => {
                  show(false)
                  if (!entry.result) edit(entry.spec)
                }}
              >
                {t('Продолжить вручную', 'Continue manually')}
              </button>
            )}
          </div>
        )
      )}
    </section>
  )
}
