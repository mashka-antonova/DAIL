import { translate, type Language } from '../../core/demo.ts'
import { number } from '../../projects/format.ts'
import type { Run } from '../../quality/types.ts'
import { label } from '../../quality/words.ts'
import type { Action } from '../actions.ts'
import { original } from './fields.ts'

// Keep recommendations in the same order as the audit, grouped by action.
export function suggestionsFor(run: Run, lang: Language) {
  const t = translate(lang)
  const n = (v: number) => number(v, lang)
  const suggestions: { action: Action; detail: string }[] = []
  const padded = new Map(
    run.findings.filter((f) => f.code === 'spaces').map((f) => [f.columns[0], f.count]),
  )
  for (const p of run.profiles) {
    const columnId = 'c' + p.index
    const outer = padded.get(p.index) ?? 0
    // The audit counts all-whitespace strings separately from padded values.
    if (outer + p.space > 0) {
      const detail = [t('Ячеек', 'Cells') + ' · ' + n(outer + p.space)]
      if (p.space) detail.push(t('Станут пустыми', 'Will become empty') + ' · ' + n(p.space))
      suggestions.push({ action: { kind: 'trim_text', columnId }, detail: detail.join('   /   ') })
    }
  }
  for (const p of run.profiles) {
    if (!p.missing) continue
    const columnId = 'c' + p.index
    const policy = run.settings.overrides[p.index] ?? run.settings.global
    const alreadyEmpty = policy.include.includes('empty') ? p.empty : 0
    suggestions.push({
      action:
        p.missing > alreadyEmpty
          ? { kind: 'normalize_missing', columnId, scope: 'audit' }
          : { kind: 'fill_missing', columnId, scope: 'audit', value: '' },
      detail:
        t('Пропусков по аудиту', 'Missing per audit') + ' · ' + n(p.missing) + ' / ' + n(run.data.rows),
    })
  }
  for (const p of run.profiles) {
    if (!p.headerIssues.length) continue
    const columnId = 'c' + p.index
    const newName = p.suggested === original(run.data, columnId) ? '' : p.suggested
    suggestions.push({
      action: { kind: 'rename_column', columnId, newName },
      detail: p.headerIssues.map((code) => label(code, t)).join(' · '),
    })
  }

  return suggestions
}
