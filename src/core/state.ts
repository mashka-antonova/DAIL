import {
  readCsv,
  auditRows,
  prepareChannels,
  groupChannels,
  assessComparison,
  type Dataset,
  type Audit,
  type Preparation,
  type Comparison,
  type Assessment,
  type Method,
} from './analysis.ts'
import { baseSteps, demoGuide, question, source, type Language, type Step } from './demo.ts'

export type Mode = 'research' | 'quick'
export type Page = 'home' | 'study' | 'projects' | 'sources' | 'help' | 'settings'
type Results = {
  data: Dataset
  quality: Audit
  prepare: Preparation
  compare: Comparison
  extra: Comparison
  conclusion: Assessment
}
type Links = Partial<Record<Step, number>>
export type Run = {
  id: number
  time: string
  trigger: Mode
  request: string
  revision: number
  plan: Step[]
  method: Method
  inputs: Links
} & { [K in Step]: { step: K; result: Results[K] } }[Step]
type Decision = { time: string; revision: number; choice: Method | 'add' | 'remove' }
export type Project = {
  source: typeof source
  request: string
  plan: Step[]
  revision: number
  method: Method
  selected: Step
  runs: Run[]
  latest: Links
  decisions: Decision[]
  created: string
  updated: string
}
export type State = {
  schema: 1
  lang: Language
  dark: boolean
  hints: boolean
  page: Page
  mode: Mode
  draft: string
  attached: boolean
  project: Project | null
  message: 'unsupported' | 'source' | 'error' | null
}
export const initial: State = {
  schema: 1,
  lang: 'ru',
  dark: false,
  hints: true,
  page: 'home',
  mode: 'research',
  draft: '',
  attached: false,
  project: null,
  message: null,
}
export type Action =
  | { type: 'page'; page: Page }
  | { type: 'draft'; value: string }
  | { type: 'mode'; mode: Mode }
  | { type: 'lang'; lang: Language }
  | { type: 'theme'; dark: boolean }
  | { type: 'hints' }
  | { type: 'example' | 'attach' | 'detach' | 'reset' }
  | { type: 'start' | 'open' | 'run' | 'finish' | 'toggleExtra'; time: string }
  | { type: 'method'; method: Method; time: string }
  | { type: 'select'; step: Step }

const dependencies: Record<Step, Step[]> = {
  data: [],
  quality: ['data'],
  prepare: ['quality'],
  compare: ['prepare'],
  extra: ['compare'],
  conclusion: ['compare'],
}

export function lookup<K extends Step>(runs: Run[], links: Links, step: K): Results[K] | undefined {
  const id = links[step]
  const run = id ? runs[id - 1] : undefined
  if (run?.step === step) return run.result as Results[K]
}
export const current = <K extends Step>(project: Project, step: K) =>
  lookup(project.runs, project.latest, step)

export function required(project: Project, step: Step): Step | undefined {
  const missing = dependencies[step].find((s) => !current(project, s))
  return missing ? (required(project, missing) ?? missing) : undefined
}
export function status(project: Project, step: Step) {
  if (current(project, step)) return 'done'
  if (project.runs.some((run) => run.step === step)) return 'stale'
  return required(project, step) ? 'planned' : 'ready'
}

function createProject(request: string, plan: Step[], time: string): Project {
  return {
    source,
    request,
    plan,
    selected: 'data',
    method: 'trim',
    revision: 1,
    runs: [],
    latest: {},
    decisions: [],
    created: time,
    updated: time,
  }
}

function execute(p: Project, step: Step, csv: string, trigger: Mode, time: string): Project {
  if (!p.plan.includes(step) || current(p, step) || required(p, step)) return p
  const metadata = {
    id: p.runs.length + 1,
    time,
    trigger,
    request: p.request,
    revision: p.revision,
    plan: p.plan,
    method: p.method,
    inputs: p.latest,
  }
  let run: Run
  switch (step) {
    case 'data':
      run = { ...metadata, step, result: readCsv(csv) }
      break
    case 'quality':
      run = { ...metadata, step, result: auditRows(current(p, 'data')!) }
      break
    case 'prepare':
      run = { ...metadata, step, result: prepareChannels(current(p, 'data')!.rows, p.method) }
      break
    case 'compare':
      run = { ...metadata, step, result: groupChannels(current(p, 'prepare')!) }
      break
    case 'extra':
      run = {
        ...metadata,
        step,
        result: groupChannels(current(p, 'prepare')!, current(p, 'quality')!.repeats),
      }
      break
    case 'conclusion':
      run = { ...metadata, step, result: assessComparison(current(p, 'compare')!) }
      break
  }
  return { ...p, runs: [...p.runs, run], latest: { ...p.latest, [step]: run.id }, updated: time }
}

function finish(project: Project, csv: string, time: string) {
  // A quick answer has no permission to run the optional sensitivity check.
  return baseSteps.reduce((p, step) => execute(p, step, csv, 'quick', time), project)
}

function revise(p: Project, choice: Decision['choice'], time: string): Project {
  const revision = p.revision + 1
  const changed = {
    ...p,
    revision,
    updated: time,
    decisions: [...p.decisions, { choice, revision, time }],
  }
  if (choice === 'add') {
    const plan = [...p.plan]
    plan.splice(plan.indexOf('compare') + 1, 0, 'extra')
    return { ...changed, plan }
  }
  if (choice === 'remove') {
    return {
      ...changed,
      plan: p.plan.filter((s) => s !== 'extra'),
      selected: p.selected === 'extra' ? 'compare' : p.selected,
    }
  }
  if (p.method === choice) return p
  // Keep old runs available in History. Only preparation and its descendants expire.
  const latest = { ...p.latest }
  const stale = new Set<Step>(['prepare'])
  for (const step of Object.keys(dependencies) as Step[]) {
    if (dependencies[step].some((dep) => stale.has(dep))) stale.add(step)
  }
  for (const step of stale) delete latest[step]
  return { ...changed, method: choice, latest }
}

export function reducerFor(csv: string) {
  return (state: State, action: Action): State => {
    const p = state.project
    switch (action.type) {
      case 'theme':
        return { ...state, dark: action.dark }
      case 'lang':
        return { ...state, lang: action.lang }
      case 'hints':
        return { ...state, hints: !state.hints }
      case 'page':
        return { ...state, page: action.page, message: null }
      case 'mode':
        return { ...state, mode: action.mode, message: null }
      case 'draft':
        return { ...state, draft: action.value, message: null }
      case 'detach':
        return { ...state, attached: false, message: null }
      case 'attach':
      case 'example':
        return {
          ...state,
          attached: true,
          page: 'home',
          message: null,
          draft: action.type === 'example' || !state.draft.trim() ? question[state.lang] : state.draft,
        }
      case 'reset':
        return { ...initial, lang: state.lang, dark: state.dark, hints: state.hints }
      case 'open': {
        const request = question[state.lang]
        return {
          ...state,
          page: 'study',
          message: null,
          mode: p ? state.mode : 'research',
          project: p ?? createProject(request, demoGuide.plan(request)!, action.time),
        }
      }
      case 'select':
        if (!p?.plan.includes(action.step)) return state
        return {
          ...state,
          mode: 'research',
          page: 'study',
          message: null,
          project: { ...p, selected: action.step },
        }
      case 'method':
        return p ? { ...state, project: revise(p, action.method, action.time), message: null } : state
      case 'toggleExtra':
        return p
          ? { ...state, project: revise(p, p.plan.includes('extra') ? 'remove' : 'add', action.time) }
          : state
      case 'start':
      case 'finish':
      case 'run': {
        let project = p
        if (action.type === 'start') {
          if (!state.attached) return { ...state, message: 'source' }
          const plan = demoGuide.plan(state.draft)
          if (!plan) return { ...state, message: 'unsupported' }
          project = p ? { ...p, request: state.draft } : createProject(state.draft, plan, action.time)
        }
        if (!project) return state
        try {
          if (action.type === 'run')
            project = execute(project, project.selected, csv, 'research', action.time)
          else if (action.type === 'finish' || state.mode === 'quick')
            project = finish(project, csv, action.time)
          return { ...state, page: 'study', project, message: null }
        } catch {
          return { ...state, message: 'error' }
        }
      }
    }
  }
}

export const storageKey = 'dail:coupons:p0:v1'
export function restore(raw: string | null): State {
  if (!raw) return initial
  const saved = JSON.parse(raw) as State
  const p = saved.project
  if (
    saved.schema !== initial.schema ||
    !['ru', 'en'].includes(saved.lang) ||
    !['research', 'quick'].includes(saved.mode) ||
    (!p && saved.page === 'study') ||
    !['home', 'study', 'sources', 'settings', 'projects', 'help'].includes(saved.page) ||
    (p &&
      (p.source.version !== source.version ||
        !p.plan.includes(p.selected) ||
        !baseSteps.every((s) => p.plan.includes(s)) ||
        !p.runs.every((run, i) => run.id === i + 1)))
  ) {
    throw new Error('Unsupported saved state')
  }
  if (p && Object.entries(p.latest).some(([step, id]) => p.runs[id - 1]?.step !== step)) {
    throw new Error('Invalid run reference')
  }
  const data = p && current(p, 'data')
  if (data) {
    data.rows.forEach((row) => Object.freeze(row))
    Object.freeze(data.rows)
    Object.freeze(data.fields)
    Object.freeze(data)
  }
  return saved
}
