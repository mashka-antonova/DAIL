import type { ReactNode } from 'react'
import { useDail } from '../../ui.tsx'
import { bytes, separator } from '../../projects/api.ts'
import type { Finding, PanelProps, Ready } from '../types.ts'
import { label } from '../words.ts'
import { useNumbers } from '../Charts.tsx'

export function Link({
  children,
  open,
  title,
}: {
  children: ReactNode
  open?: () => void
  title?: string
}) {
  return open ? (
    <button className="qp-link" type="button" onClick={open} title={title}>
      {children}
    </button>
  ) : (
    <>{children}</>
  )
}

export function showValue(value: string) {
  return value === ''
    ? '∅'
    : value
        .replace(/^( +)|( +)$/g, (m) => '␣'.repeat(m.length))
        .replaceAll('\t', '⇥')
        .replaceAll('\n', '↵')
        .replaceAll('\r', '␍')
        .replaceAll('\u00a0', '⍽')
}

export function Facts({ items }: { items: [string, ReactNode, (() => void)?][] }) {
  return (
    <dl className="qp-facts">
      {items.map(([name, value, open]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>
            <Link open={open}>{value}</Link>
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function Source({ data }: Pick<PanelProps, 'data'>) {
  const { t, state } = useDail()
  return (
    <details className="qp-info">
      <summary>{t('Сведения об исходном CSV', 'Source CSV details')}</summary>
      <p className="qp-source">
        <span>{data.name}</span>
        <span>{bytes(data.bytes, state.lang)}</span>
        <span>
          {t('Кодировка', 'Encoding')} · {data.encoding.toUpperCase()}
        </span>
        <span>
          {t('Разделитель', 'Delimiter')} · {separator(data.delimiter, t)}
        </span>
      </p>
    </details>
  )
}

export function FindingLinks({ items, props }: { items: Finding[]; props: Ready }) {
  const { t, n } = useNumbers()
  return (
    <div className="qp-flags">
      {items.map((f) => {
        const names = f.columns.map((c) => props.data.columns[c]).join(', ')
        const name = f.ruleId
          ? props.run.settings.rules.find((r) => r.id === f.ruleId)?.name
          : label(f.code, t)
        return (
          <button
            type="button"
            key={f.id}
            onClick={() => props.finding(f)}
            data-severity={f.severity}
            title={names + ' · ' + label(f.severity, t)}
          >
            <span>
              {name}
              {f.columns.length === 1 ? ' · ' + names : ''}
            </span>
            {f.code !== 'header' && <b>{n(f.count)}</b>}
          </button>
        )
      })}
    </div>
  )
}
