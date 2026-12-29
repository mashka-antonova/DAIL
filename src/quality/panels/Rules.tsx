import { describeRule } from '../ruleLabels.ts'
import type { Ready } from '../types.ts'
import { Matrix, useNumbers } from '../Charts.tsx'
import { Link } from './shared.tsx'
import { label } from '../words.ts'

export function Rules(props: Ready) {
  const { n, t, fraction } = useNumbers()
  const { run, data } = props
  if (!run.settings.rules.length)
    return (
      <p className="caption">
        {t('В этом запуске собственных правил не было.', 'This run did not include any custom rules.')}
      </p>
    )
  return (
    <div className="qp-block">
      <h3>{t('Результаты по условиям запуска', 'Results for rules in this run')}</h3>
      <Matrix
        caption={t('Проверка правил', 'Rule checks')}
        numeric={[5]}
        labels={[
          t('Правило', 'Rule'),
          t('Столбец', 'Column'),
          t('Условие', 'Constraint'),
          t('Важность', 'Severity'),
          t('Если пропуск', 'If missing'),
          t('Нарушения', 'Violations'),
        ]}
        rows={run.settings.rules.map((rule) => {
          const checked = run.rules.find((r) => r.id === rule.id)
          const issue = run.findings.find((f) => f.ruleId === rule.id)
          return [
            <div className="qp-wrap">
              {rule.name}
              {rule.description && <small>{rule.description}</small>}
            </div>,
            data.columns[rule.column],
            <div className="qp-wrap">{describeRule(rule, t, n)}</div>,
            label(rule.severity, t),
            rule.kind === 'required' || rule.missing === 'fail'
              ? t('Нарушение', 'Violation')
              : t('Пропустить', 'Skip'),
            !rule.enabled ? (
              t('Выключено', 'Disabled')
            ) : !checked?.enabled ? (
              t('Не запущено', 'Skipped')
            ) : !checked.checked ? (
              t('Нет данных', 'No data')
            ) : (
              <Link open={issue ? () => props.finding(issue) : undefined}>
                {fraction(checked.count, checked.checked)}
              </Link>
            ),
          ]
        })}
      />
      <p className="caption">
        {t(
          'Доля нарушений рассчитана среди записей, к которым применялось правило. После изменения условий запусти аудит снова.',
          'Violation rates use eligible records. Run the audit again after changing the rules.',
        )}
      </p>
    </div>
  )
}
