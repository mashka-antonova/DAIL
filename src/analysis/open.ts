import { navigate } from '../projects/library.ts'
import { post, recordPath } from '../projects/api.ts'
import type { Draft } from './types.ts'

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
export function openAnalysis(table: string, question = '') {
  transfer = { table, question }
  navigate(table + '/analysis')
}
export function takeText(table: string) {
  const value = transfer?.table === table ? transfer.question : ''
  transfer = undefined
  return value
}
export function analytical(question: string, explicitOnly = false) {
  const q = question.trim()
  if (!q) return false
  if (
    /сумм|выручк|средн|медиан|максим|миним|уникал|топ|месяц|квартал|динамик|строки где|где .*[<>=]|\b(sum|average|mean|median|min|max|unique|distinct|top|revenue|month|year|where)\b/i.test(
      q,
    )
  )
    return true
  return (
    !explicitOnly &&
    !/купон|погаша|качест|пропуск|пуст|дубл|совпад|пробел|аудит|аномал|структур|провер|повтор|coupon|quality|audit|miss(ing)?|duplicat|trim|schema|empty/i.test(
      q,
    )
  )
}
export async function fromHome(
  source: { projectId: string; datasetId: string; epoch: number; versionId: number },
  question: string,
  quick: boolean,
) {
  const table = 'project/' + source.projectId + '/' + source.datasetId
  if (withAssistant()) {
    transfer = { table, question }
    return table + '/analysis/chat'
  }
  const path =
    recordPath(source.projectId, source.datasetId) + '/versions/' + source.versionId + '/questions'
  const next = await post<Draft>(path, {
    question,
    mode: quick ? 'auto' : 'review',
    epoch: source.epoch,
    requestId: requestId(),
  })
  return table + '/analysis/' + next.id + '/' + source.versionId
}
