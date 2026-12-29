import type { Finding, Status, Severity, Tab } from './types.ts'

export const statuses: Status[] = ['review', 'confirmed', 'accepted', 'deferred', 'resolved']
export const levels: Severity[] = ['error', 'warning', 'observation']
export const section = (f: Finding): Tab => {
  if (f.ruleId) return 'rules'
  if (['exact', 'normalized', 'key', 'conflict', 'missingKey'].includes(f.code)) return 'duplicates'
  if (
    [
      'emptyRows',
      'missing',
      'highMissing',
      'empty',
      'space',
      'token',
      'service',
      'emptyColumn',
    ].includes(f.code)
  )
    return 'missing'
  if (['rare', 'dominant', 'short', 'long', 'negative', 'outlier', 'zero', 'constant'].includes(f.code))
    return 'anomalies'
  return 'formats'
}

/** A finding referencing multiple fields is counted once in each field's profile. */
export function byColumn(findings: readonly Finding[]) {
  const groups = new Map<number, Finding[]>()
  for (const finding of findings) {
    const { columns } = finding
    for (const column of columns.length > 1 ? new Set(columns) : columns) {
      const group = groups.get(column)
      if (group) group.push(finding)
      else groups.set(column, [finding])
    }
  }
  return groups
}

export const anomalyKeys = [
  'rare',
  'dominant',
  'short',
  'long',
  'service',
  'zero',
  'negative',
  'outlier',
]
const anomalyCodes = new Set([...anomalyKeys, 'precision', 'units', 'timezone'])

/** A multi-field finding appears in every related detail view. Only its first
 * field provides an entry in the summary table, with the original first match. */
export function indexAnomalies(findings: readonly Finding[]) {
  const items = findings.filter((f) => anomalyCodes.has(f.code))
  const counts = new Map<number, Map<string, Finding>>()
  for (const finding of items) {
    const column = finding.columns[0]
    if (column === undefined) continue
    let group = counts.get(column)
    if (!group) {
      group = new Map()
      counts.set(column, group)
    }
    if (!group.has(finding.code)) group.set(finding.code, finding)
  }
  return { items, counts }
}

export function reviewList(findings: readonly Finding[], severity: string, status: string) {
  const byStatus: Record<Status, number> = {
    review: 0,
    confirmed: 0,
    accepted: 0,
    deferred: 0,
    resolved: 0,
  }
  const byLevel: Record<Severity, number> = { error: 0, warning: 0, observation: 0 }
  const filtered = { ...byLevel }
  const list: Finding[] = []
  for (const finding of findings) {
    byLevel[finding.severity]++
    if (finding.status) byStatus[finding.status]++
    if (status && status !== finding.status) continue
    filtered[finding.severity]++
    if (!severity || severity === finding.severity) list.push(finding)
  }
  list.sort((a, b) => levels.indexOf(a.severity) - levels.indexOf(b.severity) || b.count - a.count)
  return { byStatus, byLevel, filtered, list }
}
