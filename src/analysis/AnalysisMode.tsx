import { useDail } from '../ui.tsx'
import './analyst.css'
import './workspace.css'

export type Mode = 'ai' | 'manual' | 'study'

export function AnalysisMode({ mode, choose }: { mode: Mode; choose: (mode: Mode) => void }) {
  const { t } = useDail()
  return (
    <div className="qa-mode" role="group" aria-label={t('Режим анализа', 'Analysis mode')}>
      <button type="button" aria-pressed={mode === 'ai'} onClick={() => choose('ai')}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M7 2Q7 8 1 9Q7 9 7 15Q8 9 14 9Q8 8 7 2Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <path d="M13 1V5M11 3H15" stroke="currentColor" strokeLinecap="round" />
        </svg>
        {t('ИИ-аналитик', 'AI analyst')}
      </button>
      <button type="button" aria-pressed={mode === 'manual'} onClick={() => choose('manual')}>
        {t('Ручной расчёт', 'Manual calculation')}
      </button>
      <button type="button" aria-pressed={mode === 'study'} onClick={() => choose('study')}>
        {t('Пошаговая проверка', 'Step-by-step check')}
      </button>
    </div>
  )
}
