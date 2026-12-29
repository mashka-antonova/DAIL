import { useDail } from '../../ui.tsx'
import type { Depth } from '../analyst.ts'

export function DepthChoice({
  depth,
  change,
  disabled,
}: {
  depth: Depth
  change: (value: Depth) => void
  disabled: boolean
}) {
  const { t } = useDail()
  return (
    <div className="vi-depth" role="group" aria-label={t('Глубина анализа', 'Analysis depth')}>
      {(['quick', 'deep'] as const).map((value) => (
        <button
          key={value}
          type="button"
          disabled={disabled}
          aria-pressed={depth === value}
          onClick={() => {
            if (depth !== value) change(value)
          }}
        >
          <span aria-hidden="true">{value === 'quick' ? '↗' : '✧'}</span>
          {value === 'quick'
            ? t('Быстрый ответ', 'Quick answer')
            : t('Глубокий анализ', 'Deep analysis')}
        </button>
      ))}
    </div>
  )
}
