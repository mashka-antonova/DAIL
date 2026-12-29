import { useEffect, useRef, useState } from 'react'
import { useDail } from '../../ui.tsx'
import { get, post, problem, type Dataset, type Issue } from '../../projects/api.ts'
import { useResource } from '../../projects/library.ts'
import { Notice } from '../../projects/shared.tsx'
import { baseFor, useLog } from '../../assistant/Ask.tsx'
import { failure, running, useConfig, Limits } from '../../assistant/Codex.tsx'
import type { Draft } from '../types.ts'
import { requestId } from '../open.ts'
import { type Preview, blockedReason, progress } from './labels.tsx'
import { Packet } from './Packet.tsx'

type Props = {
  data: Dataset
  draft: Draft
  onResult: (entry: Draft) => void
  onEdit: () => void
  onManual?: () => void
}

export function AgentReview({ data, draft, onResult, onEdit, onManual }: Props) {
  const {
    t,
    library,
    state: { lang },
  } = useDail()
  const base = baseFor(library.id!, data)
  const path = base + '/questions/' + draft.id
  const config = useConfig()
  const log = useLog(data, draft.id)
  const latest = log.value?.runs.findLast((r) => r.purpose === 'report')
  const active = running(latest)
  const [titles, share] = useState(true)
  const [explain, setExplain] = useState(true)
  const [explore, setExplore] = useState(true)
  const remaining = log.value ? log.value.limit - log.value.used : 0
  const requestInsight = explain && remaining >= 2
  const canDeepen = requestInsight && log.value?.used === 0 && !draft.source.startsWith('dictionary')
  const [busy, wait] = useState('')
  const [error, warn] = useState<Issue>()
  const [cli, issue] = useState('')
  const request = {
    purpose: 'report',
    titles,
    interpret: requestInsight,
    deep: canDeepen && explore,
    context: {
      taskId: draft.id,
      section: 'analysis',
      question: draft.question,
      lang,
      groups: ['size'],
      withMeaning: true,
    },
  }
  const done = latest?.state === 'done' && latest.reply?.kind === 'report'
  const clarification = latest?.reply?.clarification
  const preview = useResource<Preview>(
    log.value && !active && !done && !clarification ? JSON.stringify(request) : '',
    (s) => post<Preview>(base + '/agent-preview', request, s),
  )
  const p = preview.value
  // The server identifies ranking requests during preview. Only one call is
  // needed to choose the fields and metric. Labels and totals stay local.
  const ranking = !!p?.payload.rankLimit
  const body = ranking ? { ...request, interpret: false, deep: false } : request
  const { interpret, deep } = body
  const enabled = config.value?.enabled
  const ready = useResource<Draft>(done ? path : '', (s) => get(path, s))
  const callback = useRef(onResult)
  useEffect(() => {
    callback.current = onResult
  }, [onResult])
  useEffect(() => {
    if (ready.value?.result) callback.current(ready.value)
  }, [ready.value])
  async function act(what: 'confirm' | 'stop' | 'local' | 'extend') {
    if (busy) return
    warn(undefined)
    issue('')
    const id = requestId()
    wait(what === 'local' ? id : what)
    try {
      if (what === 'stop' && latest) await post(base + '/agent-runs/' + latest.id + '/stop', {})
      if (what === 'extend') await post(base + '/investigations/' + draft.id + '/extend', {})
      if (what === 'local') {
        const answer = await post<Draft>(path + '/local', { epoch: data.epoch, requestId: id })
        callback.current(answer)
        return
      }
      if (what === 'confirm' && p?.token) {
        if (!enabled) {
          const result = await post<{ enabled: boolean; cliError?: string }>('/assistant', {
            enabled: true,
          })
          window.dispatchEvent(new Event('dail:config'))
          if (!result.enabled) {
            issue(result.cliError ?? 'cli_missing')
            return
          }
        }
        await post(base + '/agent-runs', { ...body, token: p.token })
      }
      log.refresh()
    } catch (e) {
      warn(problem(e))
      if (what === 'confirm') preview.refresh()
    } finally {
      wait('')
    }
  }
  const actionError = error ?? config.error ?? log.error
  const local =
    !draft.reason || draft.source.startsWith('dictionary') || p?.payload.task === 'structure'
  const fallback = (
    <div className="qa-actions">
      {local ? (
        <button type="button" className="outline" disabled={!!busy} onClick={() => void act('local')}>
          {t('Посчитать без ИИ', 'Run without AI')}
        </button>
      ) : (
        onManual && (
          <button type="button" className="outline" onClick={onManual} disabled={!!busy}>
            {t('Настроить расчёт', 'Set up calculation')}
          </button>
        )
      )}
      <button type="button" className="link" disabled={!!busy} onClick={onEdit}>
        {draft.source === 'dictionary_ai'
          ? t('Отмена', 'Cancel')
          : t('Изменить вопрос', 'Edit question')}
      </button>
    </div>
  )
  if (done)
    return ready.error ? (
      <Notice error={ready.error} retry={ready.refresh} />
    ) : (
      <p role="status">{t('Открываю отчёт…', 'Opening report…')}</p>
    )
  if (clarification)
    return (
      <div className="qa-review">
        <b>{t('Помощник уточняет', 'One clarification')}</b>
        <p>{clarification}</p>
        {fallback}
      </div>
    )
  if (active || busy.length === 32)
    return (
      <div className="qa-review" role="status">
        <strong>{progress(active ? latest : undefined, t)}</strong>
        <div className="qa-actions">
          <button
            type="button"
            className="outline"
            onClick={() =>
              active
                ? void act('stop')
                : void post(base + '/questions/' + busy + '/stop', {}).catch((e) => warn(problem(e)))
            }
          >
            {t('Остановить', 'Stop')}
          </button>
          {active && log.value && (
            <small className="caption">
              {t('Обращения к ИИ', 'AI calls')} · {log.value.used} /{' '}
              {latest?.info.deep ? 3 : log.value.limit}
            </small>
          )}
        </div>
        {actionError && <Notice error={actionError} />}
      </div>
    )
  if (p?.localRanking)
    return (
      <section className="qa-review">
        <p>
          {t(
            'DAIL может составить рейтинг по каждой группе на компьютере. Вопрос в Codex не отправляется.',
            'DAIL can calculate a ranking for each group on your computer without sending the question to Codex.',
          )}
        </p>
        <div className="qa-actions">
          <button
            type="button"
            className="primary qa-local-ranking"
            disabled={!!busy}
            onClick={() => void act('local')}
          >
            {t('Показать рейтинг', 'Show ranking')}
          </button>
          <button type="button" className="link" disabled={!!busy} onClick={onEdit}>
            {t('Изменить вопрос', 'Edit question')}
          </button>
        </div>
        {actionError && <Notice error={actionError} />}
      </section>
    )
  const problemCode = cli || latest?.error
  return (
    <section className="qa-review">
      {problemCode && (
        <div role="alert" className="qa-note">
          <strong>{t('Отчёт ещё не готов. ', 'No report yet. ')}</strong>
          {failure(problemCode, t)}
          {latest && <Limits info={latest.info} />}
        </div>
      )}
      {actionError && (
        <Notice
          error={actionError}
          retry={() => {
            config.refresh()
            log.refresh()
          }}
        />
      )}
      {preview.error ? (
        <Notice error={preview.error} retry={preview.refresh} />
      ) : !p || !log.value ? (
        <p role="status">{t('Проверяю, что можно отправить…', 'Checking what can be shared…')}</p>
      ) : p.blocked ? (
        <p className="qa-note qa-blocked" role="alert">
          <strong>{t('Ничего не отправлено. ', 'Nothing was sent. ')}</strong>
          {blockedReason(p, t)}
        </p>
      ) : (
        <>
          <Packet
            preview={p}
            draft={draft}
            busy={!!busy}
            titles={titles}
            share={share}
            interpret={interpret}
            setExplain={setExplain}
            canDeepen={canDeepen}
            deep={deep}
            setExplore={setExplore}
            ranking={ranking}
            remaining={remaining}
            used={log.value.used}
            limit={log.value.limit}
          />
          <div className="qa-actions">
            {remaining <= 0 ? (
              <button
                type="button"
                className="outline"
                disabled={!!busy}
                onClick={() => void act('extend')}
              >
                {t('Разрешить ещё один запрос', 'Allow one more request')}
              </button>
            ) : (
              <button
                type="button"
                className="primary"
                disabled={!!busy || !config.value || !p.token}
                onClick={() => void act('confirm')}
              >
                {busy
                  ? t('Отправляю…', 'Sending…')
                  : enabled
                    ? t('Подтвердить и отправить', 'Confirm and send')
                    : t('Включить ИИ и отправить', 'Enable AI and send')}
              </button>
            )}
          </div>
        </>
      )}
      {fallback}
    </section>
  )
}
