import type { Dataset, Overview } from '../projects/api.ts'

export type Scope = { project: Overview; data: Dataset }
export type Tool = 'discovery' | 'changes' | 'metrics' | 'reconcile' | 'verify' | 'impact'

export function toolPath(project?: string, table?: string, tool?: Tool, metric?: string) {
  return ['tools', project, table, tool, metric].filter(Boolean).join('/')
}

export const toolsApi = (project: Overview) => '/projects/' + project.id + '/tools/metrics'
