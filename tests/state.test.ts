import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { baseSteps } from '../src/core/demo.ts'
import {
  current,
  initial,
  reducerFor,
  required,
  restore,
  status,
  type Action,
  type State,
} from '../src/core/state.ts'
import { asMarkdown, makeProtocol } from '../src/core/protocol.ts'

const raw = readFileSync(new URL('../src/data/coupons_demo.csv', import.meta.url), 'utf8')
const reduce = reducerFor(raw)
const time = '2026-12-27T09:10:11.012Z'
const apply = (s: State, ...actions: Action[]) => actions.reduce(reduce, s)
const start = { type: 'start', time } as const
const run = { type: 'run', time } as const
const toggle = { type: 'toggleExtra', time } as const
const finish = { type: 'finish', time } as const
const quick = { type: 'mode', mode: 'quick' } as const
const plan = apply(initial, { type: 'example' }, start)
const answer = apply(initial, quick, { type: 'example' }, start)

test('A changed CSV reaches the quick answer and exported evidence', () => {
  const updated = reducerFor(raw.replace('219,13,0009,8,', '219,13,0009,8,Онлайн'))
  const project = updated(apply(initial, quick, { type: 'example' }), start).project!
  const report = asMarkdown(makeProtocol(project, project.runs.at(-1)!, 'ru'))
  assert.match(report, /поровну записей — по 4/)
  assert.match(report, /Онлайн \| 4 \| № 2, 3, 4, 7/)
  assert.match(report, /Не указан \| 0/)
  assert.doesNotMatch(report, /Если это онлайн/)
  assert.equal(current(answer.project!, 'compare')?.buckets.at(-1)?.count, 1)
})

test('A broken saved run link is detected without executing any stages', () => {
  const copy = structuredClone(answer)
  copy.project!.latest.quality = copy.project!.latest.compare!
  assert.throws(() => restore(JSON.stringify(copy)), /Invalid run reference/)
  assert.equal(answer.project!.runs.length, 5)
})

test('A plan waits for input. Opening a blocked stage never executes its dependencies', () => {
  assert.deepEqual(plan.project!.plan, baseSteps)
  assert.equal(plan.project!.runs.length, 0)
  const blocked = apply(plan, { type: 'select', step: 'compare' }, run)
  assert.equal(required(blocked.project!, 'compare'), 'data')
  assert.equal(blocked.project!.runs.length, 0)
  assert.equal(apply(plan, run, run).project!.runs.length, 1)
})
test('A different question gets no demo answer. A failed parse leaves the plan intact', () => {
  const other = apply(
    initial,
    quick,
    { type: 'example' },
    { type: 'draft', value: 'Какие купоны самые прибыльные?' },
    start,
  )
  assert.equal(other.message, 'unsupported')
  assert.equal(other.project, null)
  assert.equal(apply(initial, start).message, 'source')
  const failed = reducerFor('bad input')(plan, run)
  assert.equal(failed.message, 'error')
  assert.equal(failed.project!.runs.length, 0)
})
test('Switching views mid-plan preserves facts. Finishing runs only missing mandatory steps', () => {
  const middle = apply(plan, run, { type: 'select', step: 'quality' }, run, toggle)
  const changed = apply(middle, quick, { type: 'lang', lang: 'en' }, { type: 'theme', dark: true })
  assert.equal(changed.project, middle.project)
  assert.equal(changed.project!.runs.length, 2)
  const full = apply(changed, finish, finish, { type: 'mode', mode: 'research' })
  assert.deepEqual(
    full.project!.runs.map((r) => r.step),
    baseSteps,
  )
  assert.equal(full.project!.runs[1], middle.project!.runs[1])
  assert.equal(status(full.project!, 'extra'), 'ready')
  const saved = restore(JSON.stringify(full))
  assert.deepEqual(saved, full)
  assert.ok(Object.isFrozen(current(saved.project!, 'data')!.rows[4]))
})
test('Extra comparison can be added, executed and removed without overwriting the baseline', () => {
  const checked = apply(answer, toggle, { type: 'select', step: 'extra' }, run)
  assert.deepEqual(
    current(checked.project!, 'extra')?.buckets.map((b) => b.count),
    [4, 2, 1],
  )
  const removed = apply(checked, toggle)
  assert.deepEqual(removed.project!.plan, baseSteps)
  assert.equal(current(removed.project!, 'compare'), current(answer.project!, 'compare'))
  assert.equal(current(removed.project!, 'data')?.rows.length, 8)
  assert.equal(removed.project!.runs.length, 6)
})
test('Changing the method expires only its dependents and keeps historic reports stable', () => {
  const p = apply(answer, toggle, { type: 'select', step: 'extra' }, run)
  const original = p.project!
  const old = asMarkdown(makeProtocol(original, original.runs[3]!, 'ru'))
  const rawMethod = apply(p, { type: 'method', method: 'raw', time })
  assert.deepEqual(
    rawMethod.project!.plan.map((s) => status(rawMethod.project!, s)),
    ['done', 'done', 'stale', 'stale', 'stale', 'stale'],
  )
  const next = apply(rawMethod, quick, finish)
  assert.equal(next.project!.runs.length, 9)
  assert.equal(current(next.project!, 'quality'), current(original, 'quality'))
  assert.deepEqual(
    current(next.project!, 'compare')?.buckets.map((b) => b.count),
    [3, 3, 1, 1],
  )
  assert.equal(asMarkdown(makeProtocol(next.project!, next.project!.runs[3]!, 'ru')), old)
  assert.equal(status(next.project!, 'extra'), 'stale')
})
test('Reports use the run metadata, the real functions and raw evidence in both languages', () => {
  const p = answer.project!
  const quality = makeProtocol(p, p.runs[1]!, 'ru')
  const md = asMarkdown(quality)
  for (const item of ['auditRows', 'V1', '0042', '␣Касса␣', '12,5', '№ 2, 3', time])
    assert.ok(md.includes(item), item)
  assert.doesNotMatch(md, /python|sql/i)
  assert.match(asMarkdown(makeProtocol(p, p.runs[1]!, 'en')), /12\.5%/)
  assert.match(asMarkdown(makeProtocol(p, p.runs[3]!, 'ru')), /Касса \| 4 \| № 1, 5, 6, 8/)
  assert.equal(p.runs.length, 5)
})
