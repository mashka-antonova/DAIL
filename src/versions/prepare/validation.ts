import type { Action } from '../actions.ts'
import { actionId, blank } from './fields.ts'

// Validate the final headers together. A swap is valid even if either edit
// in isolation would temporarily duplicate a column name.
export function checkPlan(columns: readonly string[], actions: readonly Action[]) {
  const names = columns.slice()
  const selected = new Set<string>()
  let missingValue = false
  for (const action of actions) {
    selected.add(actionId(action))
    if (action.kind === 'rename_column') names[Number(action.columnId.slice(1))] = action.newName
    if (action.kind === 'fill_missing' && blank(action.value)) missingValue = true
  }
  const seen = new Set<string>()
  const invalidNames = new Set<string>()
  for (const name of names) {
    if (blank(name) || seen.has(name)) invalidNames.add(name)
    seen.add(name)
  }
  const trimsMissing = actions.some(
    (action) =>
      'scope' in action && selected.has(actionId({ kind: 'trim_text', columnId: action.columnId })),
  )
  return { invalidNames, selected, missingValue, trimsMissing }
}
