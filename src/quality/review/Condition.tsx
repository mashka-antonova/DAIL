import type { Run, Finding } from '../types.ts'
import { label } from '../words.ts'
import { describeRule, normalizationLabels, formatName } from '../ruleLabels.ts'
import { useNumbers } from '../Charts.tsx'

export function Condition({ run, f }: { run: Run; f: Finding }) {
  const { n, t } = useNumbers()
  const { code, param } = f
  const s = run.settings
  const i = f.columns[0]!
  const p = run.profiles[i]
  const policy = s.overrides[i] ?? s.global
  const rule = f.ruleId && s.rules.find((r) => r.id === f.ruleId)
  const fields = (indices: number[]) => indices.map((c) => run.data.columns[c]).join(' + ')
  if (rule)
    return (
      <p>
        <b>{rule.name}</b> {rule.description} · {describeRule(rule, t, n)} ·{' '}
        {rule.kind === 'required' || rule.missing === 'fail'
          ? t('Пропуск нарушает правило', 'Missing values fail')
          : t('Пропуски исключены', 'Missing values excluded')}
      </p>
    )
  let condition: string
  if (code === 'header')
    condition =
      p?.headerIssues.map((k) => label(k, t)).join(', ') + ' · ' + s.style + ' → ' + p?.suggested
  else if (code === 'exact')
    condition = t(
      'Совпадают все исходные поля, включая регистр и пробелы. Номер записи не участвует.',
      'All original fields match, including case and spaces. Record numbers are excluded.',
    )
  else if (code === 'normalized')
    condition =
      t('Игнорируем различия', 'Differences ignored') +
      ' · ' +
      s.normalize.map((k) => normalizationLabels(t)[k]).join(', ')
  else if (['key', 'conflict', 'missingKey'].includes(code))
    condition =
      t('Ключ', 'Key') +
      ' · ' +
      fields(s.keys) +
      (code === 'conflict'
        ? ' · ' + t('Должны совпадать', 'Expected to agree') + ' · ' + fields(s.constant)
        : '')
  else if (code === 'outlier' && p?.stats)
    condition =
      'x < ' +
      n(p.stats.lower) +
      ' ' +
      t('или', 'or') +
      ' x > ' +
      n(p.stats.upper) +
      ' · ' +
      n(s.thresholds.iqr) +
      ' × IQR'
  else if (code === 'short' || code === 'long')
    condition = t('Длина строки', 'Text length') + (code === 'short' ? ' < ' : ' > ') + n(Number(param))
  else if (code === 'rare' || code === 'dominant')
    condition =
      t('Доля среди заполненных', 'Share of non-missing values') +
      (code === 'rare' ? ' < ' : ' > ') +
      n(Number(param)) +
      ' %'
  else if (['highMissing', 'missing', 'emptyColumn'].includes(code))
    condition =
      (code === 'highMissing'
        ? t('Доля пропусков', 'Missing rate') + ' > ' + n(Number(param)) + ' % · '
        : '') + policy.include.map((k) => label(k, t)).join(', ')
  else if (code === 'token' || code === 'service')
    condition =
      t('Словарь', 'Dictionary') +
      ' · ' +
      (policy.caseSensitive
        ? t('Регистр важен', 'Case sensitive')
        : t('Без учёта регистра', 'Case insensitive')) +
      ' · ' +
      (code === 'token' ? policy.tokens : policy.services).join(', ')
  else if (['mixed', 'mixedFormat', 'ambiguous', 'invalid'].includes(code))
    condition =
      t('Регион', 'Region') +
      ' · ' +
      label(policy.region, t) +
      (param
        ? ' · ' +
          t('Основной вариант', 'Most common interpretation') +
          ' · ' +
          formatName(String(param), t)
        : '')
  else if (code === 'zero' || code === 'negative') condition = code === 'zero' ? 'x = 0' : 'x < 0'
  else return null
  return (
    <p>
      {t('Условие', 'Condition')} · {condition}
    </p>
  )
}
