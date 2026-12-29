import { navigate } from '../projects/library.ts'
import { post, recordPath } from '../projects/api.ts'
import type { Draft } from './types.ts'
import type { Mode } from './AnalysisMode.tsx'

export const requestId = () => crypto.randomUUID().replaceAll('-', '')

// This only chooses whether to prepare a preview. It never authorizes sending.
export function withAssistant() {
  try {
    return sessionStorage.getItem('dail:analysis:local') !== 'yes'
  } catch {
    return true
  }
}
export function preferAssistant(enabled: boolean) {
  try {
    sessionStorage.setItem('dail:analysis:local', enabled ? 'no' : 'yes')
  } catch {
    /* optional */
  }
}

// Keep the text out of browser history and URLs.
let transfer: { table: string; question: string } | undefined
export function openAnalysis(table: string, question = '', destination?: 'manual' | 'chat') {
  transfer = { table, question }
  navigate(table + '/analysis' + (destination ? '/' + destination : ''))
}
export function takeText(table: string) {
  const value = transfer?.table === table ? transfer.question : ''
  transfer = undefined
  return value
}
export async function fromHome(
  source: { projectId: string; datasetId: string; epoch: number; versionId: number },
  question: string,
  mode: Mode,
) {
  const table = 'project/' + source.projectId + '/' + source.datasetId
  if (mode === 'ai' || mode === 'study') {
    transfer = { table, question }
    return table + (mode === 'study' ? '/study' : '/analysis/chat')
  }
  if (!question.trim()) return table + '/analysis/manual'
  const path =
    recordPath(source.projectId, source.datasetId) + '/versions/' + source.versionId + '/questions'
  const next = await post<Draft>(path, {
    question,
    mode: 'auto',
    epoch: source.epoch,
    requestId: requestId(),
  })
  return table + '/analysis/' + next.id + '/' + source.versionId
}
