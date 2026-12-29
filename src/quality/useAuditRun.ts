import { useEffect, useMemo, useState } from 'react'
import { get, post, problem, type Issue } from '../projects/api.ts'
import type { Summary, SettingsData, Run, Rule } from './types.ts'

type SourceRun = Pick<Summary, 'id' | 'versionId' | 'time' | 'algorithm'> & { settings: SettingsData }
export type History = {
  runs: Summary[]
  revision: number
  settings: SettingsData
  sourceRun: SourceRun | null
}

const active = (r: Summary) => r.state === 'queued' || r.state === 'running'

// Compare the four copies of the plan only when their contents may have changed.
function usePlanKey(settings?: SettingsData) {
  return useMemo(() => JSON.stringify(settings), [settings])
}

export function useAuditRun(
  base: string,
  initial: History,
  requested: string | undefined,
  onLaunch: () => void,
) {
  const [history, setHistory] = useState(initial)
  const [settings, change] = useState(initial.settings)
  const [draft, setDraft] = useState<Rule>()
  const [error, setError] = useState<Issue>()
  const [saving, setSaving] = useState(false)
  const [saved, note] = useState(false)
  const [run, setRun] = useState<Run>()
  const [loading, select] = useState<string | undefined>(
    () => initial.runs.find((r) => r.state === 'done' && (!requested || r.id === requested))?.id,
  )
  const [poll, tick] = useState(0)
  const [stalled, fail] = useState(false)
  const [selected, watch] = useState<string>()
  const current = history.runs.find(active)
  const busy = !!current || saving || !!selected

  const source = history.sourceRun
  const plan = usePlanKey(settings)
  const changed = plan !== usePlanKey(history.settings)
  const samePlan = plan === usePlanKey(source?.settings)
  const unsynced = plan !== usePlanKey(run?.settings) && !!run
  const reset = () => {
    setError(undefined)
    note(false)
    fail(false)
  }

  useEffect(() => {
    if (!loading) return
    const c = new AbortController()
    get<Run>(base + '/' + loading, c.signal)
      .then((result) => {
        if (c.signal.aborted) return
        if (result.state === 'done') setRun(result)
        select(undefined)
      })
      .catch((e) => {
        if (!c.signal.aborted) {
          setError(problem(e))
          select(undefined)
        }
      })
    return () => c.abort()
  }, [base, loading])
  useEffect(() => {
    if ((!current && !selected) || stalled) return
    const c = new AbortController()
    const task = setTimeout(async () => {
      try {
        const h = await get<History>(base, c.signal)
        if (c.signal.aborted) return
        const status = h.runs.find((r) => r.id === (selected ?? current?.id))
        setHistory(h)
        if (!status || !active(status)) {
          watch(undefined)
          if (status?.state === 'done') {
            select(status.id)
            note(false)
          }
          if (status?.state === 'error') setError({ code: status.error ?? 'calculation' })
        }
        tick((n) => n + 1)
      } catch (e) {
        if (!c.signal.aborted) {
          setError(problem(e))
          fail(true)
        }
      }
    }, 350)
    return () => {
      clearTimeout(task)
      c.abort()
    }
  }, [current, selected, base, poll, stalled])
  async function submit(launch: boolean, previous?: SourceRun) {
    if (busy || draft) return
    reset()
    setSaving(true)
    try {
      const reply = await post<{ id: string; revision: number; settings: SettingsData }>(
        launch ? base : base + '/plan',
        {
          settings: previous?.settings ?? settings,
          revision: history.revision,
          sourceRunId: previous?.id,
        },
      )
      change((draft) => (draft === settings && !(previous && changed) ? reply.settings : draft))
      setHistory((h) => ({ ...h, settings: reply.settings, revision: reply.revision }))
      if (launch) {
        watch(reply.id)
        onLaunch()
      } else note(true)
    } catch (e) {
      setError(problem(e))
      window.scrollTo(0, 0)
    } finally {
      setSaving(false)
    }
  }
  async function cancel() {
    reset()
    try {
      await post(base + '/' + (selected ?? current?.id) + '/cancel', {})
    } catch (e) {
      setError(problem(e))
    }
  }
  const start = () => void submit(true, samePlan && source ? source : undefined)

  function edit(next: SettingsData) {
    reset()
    change(next)
  }
  function updateRun(next: Run) {
    setRun((previous) => (previous?.id === next.id ? next : previous))
  }
  return {
    history,
    current,
    source,
    loading,
    select,
    busy,
    saving,
    saved,
    error,
    stalled,
    retry: reset,
    settings,
    edit,
    draft,
    setDraft,
    changed,
    samePlan,
    unsynced,
    run,
    updateRun,
    start,
    submit,
    cancel,
  }
}
