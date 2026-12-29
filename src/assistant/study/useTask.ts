import { useCallback, useEffect, useRef, useState } from 'react'
import { get, post, problem, type Issue } from '../../projects/api.ts'
import type { Task } from './model.ts'

// Keep the last snapshot on screen while the server is working. Discard outdated
// reads if an explicit user action or the next investigation supersedes them.
export function useTask(path: string) {
  const [task, setTask] = useState<Task>()
  const [error, note] = useState<Issue>()
  const [busy, mark] = useState(false)
  const writing = useRef(false)
  const pending = useRef<AbortController | null>(null)

  const refresh = useCallback(async () => {
    if (writing.current) return
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    try {
      const current = await get<Task>(path, controller.signal)
      if (!controller.signal.aborted) {
        setTask(current)
        note(undefined)
      }
    } catch (e) {
      if (!controller.signal.aborted) note(problem(e))
    }
  }, [path])

  useEffect(() => {
    void refresh()
    window.addEventListener('dail:study', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      pending.current?.abort()
      window.removeEventListener('dail:study', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [refresh])
  useEffect(() => {
    if (task?.status !== 'running' || error || busy) return
    const id = window.setTimeout(refresh, 550)
    return () => window.clearTimeout(id)
  }, [refresh, task, error, busy])
  async function submit(action: string, body: object, answer = false) {
    if (writing.current || !task?.active) return
    writing.current = true
    pending.current?.abort()
    mark(true)
    note(undefined)
    try {
      const next = await post<Task>(path + action, body)
      setTask(next)
      if (answer && next.mode === 'quick' && !next.clarification) {
        setTask(await post<Task>(path + '/answer', { revision: next.revision, epoch: next.epoch }))
      }
      return true
    } catch (e) {
      note(problem(e))
      return false
    } finally {
      writing.current = false
      mark(false)
    }
  }
  return { task, error, refresh, submit, busy }
}
