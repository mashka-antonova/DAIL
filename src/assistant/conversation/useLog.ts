import { useEffect } from 'react'
import { useDail } from '../../ui.tsx'
import { get, type Dataset } from '../../projects/api.ts'
import { useResource } from '../../projects/library.ts'
import type { Spec } from '../../analysis/types.ts'
import type { SharedFact } from '../context/facts.ts'
import type { Action } from '../study/model.ts'
import { running, type Status } from '../Codex.tsx'
import { baseFor } from './session.ts'

type Answer = {
  kind: 'plan' | 'clarification' | 'explanation' | 'query' | 'report'
  query?: Spec
  plan: Action[]
  clarification: string
  facts: SharedFact[]
  hypotheses: string[]
  limitations: string[]
  checks: string[]
  future: string[]
}
export type Run = Status & {
  task: string
  question: string
  purpose: 'plan' | 'explain' | 'query' | 'report'
  reply: Answer | null
  stale: boolean
  decision: 'accepted' | 'rejected' | null
  auditId?: string
  sent: number
}
type Log = { used: number; limit: number; runs: Run[] }

export function useLog(data: Dataset, taskId: string) {
  const { library } = useDail()
  const path = taskId ? baseFor(library.id!, data) + '/agent-runs?task=' + taskId : ''
  const log = useResource<Log>(path, (s) => get(path, s), true)
  const run = log.value?.runs.at(-1)
  useEffect(() => {
    if (!running(run)) return
    const timeout = setTimeout(log.refresh, 600)
    return () => clearTimeout(timeout)
  }, [run, log.refresh])
  useEffect(() => {
    window.addEventListener('dail:log', log.refresh)
    return () => window.removeEventListener('dail:log', log.refresh)
  }, [log.refresh])
  return log
}
