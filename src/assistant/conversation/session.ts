import { recordPath, type Dataset } from '../../projects/api.ts'

export type Scope = {
  section: 'table' | 'quality' | 'finding' | 'comparison' | 'preparation' | 'study' | 'dictionary'
  columnId?: string | null
  question?: string
  label?: string
  detail?: string
  taskId?: string
  auditId?: string
  findingId?: string
  beforeId?: number
  afterId?: number
  purpose?: 'plan' | 'explain'
  missing?: boolean
}

export const baseFor = (id: string, data: Dataset) =>
  recordPath(id, data.id) + '/versions/' + data.versionId
const remember = (data: Dataset) => 'dail:study:' + data.id + ':' + data.versionId
export function previous(data: Dataset) {
  try {
    return sessionStorage.getItem(remember(data)) ?? ''
  } catch {
    return ''
  }
}
export function store(data: Dataset, id: string) {
  try {
    sessionStorage.setItem(remember(data), id)
  } catch {
    /* optional */
  }
}
