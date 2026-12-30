import type { Table } from '../../analysis/analyst.ts'
import { useDail } from '../../ui.tsx'
import { formula, type PromptRule } from './model.ts'

export function Rules({ rules, tables }: { rules?: PromptRule[]; tables: Table[] }) {
  const { t } = useDail()
  if (!rules?.length) return null
  return (
    <details className="va-sources" data-dialog-only>
      <summary>
        {t('Правила проекта для ИИ', 'Project rules for AI')} · {rules.length}
      </summary>
      {rules.map((rule) => {
        const table = tables[Number(rule.table.slice(1)) - 1]
        return (
          <div className="va-source" key={rule.name}>
            <strong>
              {rule.name} · {t('ред.', 'rev.')} {rule.revision} · {table?.name}
            </strong>
            <p>
              {formula(rule.spec, table?.columns ?? [], t)} {rule.unit}
            </p>
            {rule.description && <p className="qa-caption">{rule.description}</p>}
          </div>
        )
      })}
    </details>
  )
}
