import { useEffect, useMemo, useRef, useState } from 'react'
import { useDail } from '../../ui.tsx'
import { get, post, problem, type Dataset, type Issue } from '../../projects/api.ts'
import { navigate, useResource } from '../../projects/library.ts'
import { openAnalysis, preferAssistant } from '../../analysis/open.ts'
import { running, useConfig } from '../Codex.tsx'
import type { SendBody } from '../Context.tsx'
import type { Task, TaskSummary } from '../study/model.ts'
import { baseFor, previous, store, type Scope } from './session.ts'
import { useLog, type Run } from './useLog.ts'

export type Props = {
  data: Dataset
  scope: Scope
  close: () => void
  draft: { key: string; text: string }
}

export function useConversation({ data, scope, close, draft }: Props) {
  const { library } = useDail()
  const table = 'project/' + library.id + '/' + data.id
  const root = baseFor(library.id!, data)
  const studies = root + '/investigations'
  const config = useConfig()
  const tasks = useResource<TaskSummary[]>(studies, (s) => get(studies, s))
  const [task, select] = useState(() => scope.taskId ?? previous(data))
  const draftKey = useMemo(() => JSON.stringify([root, scope, task]), [root, scope, task])
  const [question, edit] = useState(() =>
    draft.key === draftKey ? draft.text : (scope.question ?? ''),
  )
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    draft.key = draftKey
    draft.text = question
  }, [draftKey, question, draft])
  const [purpose, choose] = useState<'plan' | 'explain'>(
    scope.purpose ?? (scope.section === 'table' ? 'plan' : 'explain'),
  )
  const [research, advanced] = useState(scope.section !== 'table')
  const [form, show] = useState(false)
  const [busy, work] = useState(false)
  const [error, warn] = useState<Issue>()
  const [cached, cache] = useState(false)
  const [column, pick] = useState(scope.columnId ?? '')
  const selected = tasks.value?.find((v) => v.id === task)
  const log = useLog(data, task)
  const latest = log.value?.runs.at(-1)
  const full = log.value && log.value.used >= log.value.limit
  const active = running(latest)
  const enabled = config.value?.enabled
  function change(id: string) {
    select(id)
    store(data, id)
    show(false)
    warn(undefined)
    cache(false)
  }
  async function request(fn: () => Promise<void>) {
    if (busy) return
    work(true)
    warn(undefined)
    try {
      await fn()
    } catch (e) {
      warn(problem(e))
    } finally {
      work(false)
    }
  }
  async function ensure() {
    if (task) return task
    const next = await post<Task>(studies, {
      question,
      mode: 'research',
      columnId: column || null,
      epoch: data.epoch,
    })
    change(next.id)
    tasks.refresh()
    return next.id
  }
  function local() {
    void request(async () => {
      const id = await ensure()
      close()
      navigate(table + '/study/' + id + '/' + data.versionId)
    })
  }
  function send(body: SendBody) {
    void request(async () => {
      const result = await post<{ id: string; cached: boolean }>(root + '/agent-runs', body)
      show(false)
      edit('')
      cache(result.cached)
      window.dispatchEvent(new Event('dail:log'))
    })
  }

  function report() {
    if (busy || !question.trim()) return
    preferAssistant(true)
    close()
    openAnalysis(table, question)
  }

  function decide(run: Run, accept: boolean) {
    void request(async () => {
      await post(root + '/agent-runs/' + run.id + '/decision', { accept })
      window.dispatchEvent(new Event('dail:study'))
      window.dispatchEvent(new Event('dail:log'))
      if (accept && run.reply?.plan.length) {
        close()
        navigate(table + '/study/' + task)
      }
    })
  }

  function stop() {
    if (!latest) return
    void request(async () => {
      await post(root + '/agent-runs/' + latest.id + '/stop', {})
      log.refresh()
    })
  }

  function extend() {
    void request(async () => {
      await post(studies + '/' + task + '/extend', {})
      log.refresh()
    })
  }

  function prepare() {
    void request(async () => {
      await ensure()
      show(true)
    })
  }

  function changeTask(id: string) {
    change(id)
    edit('')
  }

  return {
    table,
    config,
    tasks,
    task,
    question,
    edit,
    input,
    purpose,
    choose,
    research,
    advanced,
    form,
    show,
    busy,
    error,
    cached,
    column,
    pick,
    selected,
    log,
    latest,
    full,
    active,
    enabled,
    changeTask,
    local,
    send,
    report,
    decide,
    stop,
    extend,
    prepare,
  }
}
export type ConversationState = ReturnType<typeof useConversation>
