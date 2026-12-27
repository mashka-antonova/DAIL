import { useEffect, useRef, useState } from 'react'
import { useDail } from '../ui.tsx'
import { get, post, problem, type Dataset, type Issue } from '../projects/api.ts'
import { useResource } from '../projects/library.ts'
import { Notice } from '../projects/shared.tsx'
import { baseFor, useLog } from '../assistant/Ask.tsx'
import { failure, running, useConfig, Limits } from '../assistant/Codex.tsx'
import type { Draft } from './types.ts'
import { requestId } from './open.ts'
import './agent.css'

type Preview = {
  blocked: boolean
  prompt: string
  token: string
  payload: {
    question: string
    columns: {
      id: string
      title?: string
      type: string
      description?: string
      unit?: string
      role?: string
      semantic_type?: string
    }[]
    facts: { metric: string; value: number }[]
    previous?: { filtered: boolean }
    task: 'structure' | 'analysis'
  }
}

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
  const latest = log.value?.runs.filter((r) => r.purpose === 'report').at(-1)
  const active = running(latest)
  const [titles, share] = useState(true)
  const [busy, wait] = useState('')
  const [error, warn] = useState<Issue>()
  const [cli, issue] = useState('')
  const body = {
    purpose: 'report',
    titles,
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
    !active && !done && !clarification ? JSON.stringify(body) : '',
    (s) => post<Preview>(base + '/agent-preview', body, s),
  )
  const p = preview.value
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
  const full = log.value && log.value.used >= log.value.limit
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
        <strong>
          {!active
            ? t('Проверяю данные…', 'Checking data…')
            : latest?.state === 'checking'
              ? t('Проверяю подключение…', 'Checking connection…')
              : t(
                  'Помощник выбирает показатели. DAIL проверит их по таблице…',
                  'Selecting metrics and checking them against your table…',
                )}
        </strong>
        <div>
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
        </div>
        {actionError && <Notice error={actionError} />}
      </div>
    )
  const fields = p?.payload.columns ?? []
  const shared = fields.filter((c) => c.title).map((c) => c.title)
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
        <p className="qa-note" role="alert">
          {t(
            'Ничего не отправлено. В тексте могут быть значения из таблицы, имена или числа. Убери их из вопроса или оставь расчёт на компьютере.',
            'Nothing was sent. The question may contain values, names or numbers. Remove them or calculate locally.',
          )}
        </p>
      ) : (
        <>
          <strong>
            {p.payload.task === 'structure'
              ? t(
                  'Помощник опишет поля и предложит, что означает строка. DAIL проверит пропуски и уникальность.',
                  'The assistant will describe the fields and suggest what each row means. DAIL checks missing values and uniqueness.',
                )
              : t(
                  'Помощник выберет показатели. DAIL посчитает их по этой версии и откроет отчёт.',
                  'The assistant will select metrics. DAIL will calculate them on this version and open your report.',
                )}
          </strong>
          <div className="qa-packet">
            <p>
              {t('В Codex уйдут вопрос, типы полей', 'Codex will receive your question, field types')}
              {p.payload.facts.length ? t(' и размер таблицы', ' and table size') : ''}
              {fields.some((c) => c.description || c.role || c.unit || c.semantic_type)
                ? t(', разрешённые описания из словаря', ', approved dictionary descriptions')
                : ''}
              {p.payload.previous
                ? t(
                    ' и параметры прошлого расчёта без значений фильтров',
                    ' and previous settings without filter values',
                  )
                : ''}
              .{' '}
              {t('Строки и файл останутся на компьютере.', 'Rows and the file stay on your computer.')}
            </p>
            {p.payload.previous?.filtered && (
              <p>
                {t(
                  'Для всех показателей сохранятся условия отбора из прошлого расчёта.',
                  'All measures will keep your previous filters.',
                )}
              </p>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={titles}
                disabled={!!busy}
                onChange={(e) => share(e.target.checked)}
              />
              {t('Передать названия столбцов', 'Share column names')}
              {titles && ' · ' + shared.length + t(' из ', ' of ') + fields.length}
            </label>
            {shared.length > 0 && <div className="qa-titles">{shared.join(' · ')}</div>}
            <details>
              <summary>{t('Что именно получит Codex', 'Exact request to Codex')}</summary>
              <pre tabIndex={0}>{p.prompt}</pre>
            </details>
          </div>
          <p className="caption">
            {t(
              'Один запрос расходует лимит ChatGPT. Если лимит закончится, возможен расход купленных кредитов.',
              'One request uses your ChatGPT allowance. Purchased credits may apply if it runs out.',
            )}
          </p>
          <div className="qa-actions">
            {full ? (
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
