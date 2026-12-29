import { useState, type Ref } from 'react'
import { useDail } from '../../ui.tsx'
import { when } from '../../projects/api.ts'
import { navigate, type useResource } from '../../projects/library.ts'
import { Notice } from '../../projects/shared.tsx'
import type { Catalog, Message } from '../analyst.ts'
import { AnalystReport } from './AnalystReport.tsx'

export function Earlier({ message, recalculate }: { message: Message; recalculate?: () => void }) {
  const {
    state: { lang },
  } = useDail()
  const [expanded, setExpanded] = useState(false)
  return (
    <details className="va-earlier" onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary>
        {message.question} <small>{when(message.time, lang)}</small>
      </summary>
      {expanded && <AnalystReport message={message} recalculate={recalculate} />}
    </details>
  )
}

type Props = {
  ref: Ref<HTMLElement>
  route: string
  dialogId?: string
  catalog: ReturnType<typeof useResource<Catalog>>
  busy: boolean
}

export function Dialogs({ ref, route, dialogId, catalog, busy }: Props) {
  const {
    t,
    state: { lang },
  } = useDail()
  return (
    <aside
      className="qa-history va-dialogs"
      ref={ref}
      tabIndex={-1}
      aria-label={t('Диалоги проекта', 'Project conversations')}
    >
      <div className="qa-actions">
        <b>{t('Диалоги проекта', 'Project conversations')}</b>
        {dialogId && (
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => navigate(route + 'chat')}
          >
            ＋ {t('Новый диалог', 'New conversation')}
          </button>
        )}
      </div>
      {catalog.error && <Notice error={catalog.error} retry={catalog.refresh} />}
      {catalog.value?.dialogs.length === 0 && (
        <p className="caption">
          {t(
            'Здесь сохранятся вопросы и отчёты по всем таблицам проекта.',
            'Questions and reports across the project will appear here.',
          )}
        </p>
      )}
      <div className="qa-list">
        {catalog.value?.dialogs.map((dialog) => (
          <button
            type="button"
            key={dialog.id}
            aria-current={dialog.id === dialogId ? 'page' : undefined}
            disabled={busy}
            onClick={() => navigate(route + dialog.id)}
          >
            {dialog.title}
            <small>
              {dialog.stale && t('Прежние версии · ', 'Older versions · ')}
              {when(dialog.time, lang)}
            </small>
          </button>
        ))}
      </div>
    </aside>
  )
}
