export { bytes, dimensions, number, separator, when } from './format.ts'
export { describe } from './messages.ts'

export const live = location.protocol !== 'file:' && !import.meta.env.DEV
export const pageSize = 50
export const apiRoot = '/api/v1'
export const recordPath = (project: string, table: string) => `/projects/${project}/datasets/${table}`
export type ProjectFields = { name: string; description: string }
export type Summary = ProjectFields & {
  id: string
  createdAt: string
  updatedAt: string
  tableCount: number
}
export type Settings = { encoding: 'utf-8' | 'windows-1251'; delimiter: string }
export type Metadata = Settings & {
  id: string
  name: string
  columns: string[]
  rows: number
  version: string
  bytes: number
  sha256: string
  singleColumn: boolean
  quote: string
}
export type Preview = Metadata & { sample: string[][] }
export type Dataset = Metadata & {
  createdAt: string
  versionCreatedAt: string
  fileName: string
  sourceVersionId: number
  versionId: number
  activeVersionId: number
  epoch: number
  parentId: number | null
  sourceRunId: string | null
}
export type Overview = Omit<Summary, 'tableCount'> & { datasets: Dataset[] }
export type EventItem = {
  id: number
  time: string
  kind:
    | 'import'
    | 'refresh'
    | 'rename_table'
    | 'create'
    | 'propose'
    | 'preview'
    | 'apply'
    | 'cancel'
    | 'activate'
    | 'rollback'
    | 'reject'
    | 'error'
  version: string | null
  inputVersion: number | null
  outputVersion: number | null
  status: string
  source?: Pick<Dataset, 'fileName' | 'rows' | 'bytes'>
  datasetId: string | null
  durationMs: number
}
export type DataPage = {
  datasetId: string
  rows: string[][]
  total: number
  offset: number
  columns: string[]
}
export type Saved = { projectId: string; datasetId: string }
export type Issue = {
  code: string
  row?: number
  column?: number
  limit?: number
  expected?: number
  actual?: number
}
export function problem(error: unknown): Issue {
  return typeof error === 'object' && error && 'code' in error && typeof error.code === 'string'
    ? (error as Issue)
    : { code: 'offline' }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(apiRoot + path, {
    ...init,
    headers: { 'X-DAIL-Client': '1', ...init?.headers },
    cache: 'no-store',
  })
  if (!response.ok) throw await response.json().catch(() => ({ code: 'storage' }))
  return response.json()
}
export const get = <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal })
export const post = <T>(path: string, body: object, signal?: AbortSignal) =>
  request<T>(path, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
export const importsPath = (scope?: string) => (scope ? '/projects/' + scope : '') + '/imports'
export function prepare(
  file: File | { name: string },
  scope: string | undefined,
  settings: Settings,
  signal: AbortSignal,
  draft?: { batch: string; slot: string; previous?: string },
) {
  return request<Preview>(importsPath(scope) + '?' + new URLSearchParams({ ...settings, ...draft }), {
    method: 'POST',
    body: file instanceof File ? file : undefined,
    signal,
    headers: {
      'X-DAIL-Filename': encodeURIComponent(file.name),
      'Content-Type': 'application/octet-stream',
    },
  })
}
export const discard = (token: string) =>
  request('/imports/' + token, { method: 'DELETE', keepalive: true }).catch(() => undefined)
