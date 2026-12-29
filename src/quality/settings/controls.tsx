import { useState, type ReactNode } from 'react'
import type { PanelProps } from '../types.ts'

export type Config = Pick<PanelProps, 'settings' | 'change' | 'data'>

export function Check({
  value,
  children,
  toggle,
  disabled = false,
}: {
  value: boolean
  children: ReactNode
  toggle: (v: boolean) => void
  disabled?: boolean
}) {
  return (
    <label className="qp-check">
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => toggle(e.currentTarget.checked)}
        disabled={disabled}
      />
      {children}
    </label>
  )
}
export function toggle<T>(values: T[], v: T) {
  return values.includes(v) ? values.filter((s) => s !== v) : [...values, v]
}

export function Lines({
  name,
  values,
  change,
}: {
  name: string
  values: string[]
  change: (v: string[]) => void
}) {
  const [typing, setTyping] = useState<string>()
  function edit(value: string) {
    change([...new Set(value.split('\n').filter((item) => item.trim()))])
  }
  return (
    <label>
      {name}
      <textarea
        rows={4}
        value={typing ?? values.join('\n')}
        onChange={(e) => {
          setTyping(e.target.value)
          edit(e.target.value)
        }}
        onBlur={() => setTyping(undefined)}
      />
    </label>
  )
}
