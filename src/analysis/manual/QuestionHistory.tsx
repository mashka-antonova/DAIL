import { useDail } from '../../ui.tsx'
import { when, type Dataset } from '../../projects/api.ts'
import { navigate, type useResource } from '../../projects/library.ts'
import { Notice } from '../../projects/shared.tsx'
import type { Draft } from '../types.ts'

export type Item = { id: string; question: string; time: string; ready: number }

type Props = {
  entry?: Draft
  data: Dataset
  history: ReturnType<typeof useResource<Item[]>>
  route: string
  link: (id: string) => string
  busy: boolean
}

export function QuestionHistory({ entry, data, history, route, link, busy }: Props) {
  const { t, state } = useDail()
  return (
    <aside className="qa-history">
      <div className="qa-actions">
        <b>
          {t('История вопросов', 'Questions')} · {data.version}
        </b>
        {entry && (
          <button type="button" className="link" disabled={busy} onClick={() => navigate(route)}>
            ＋ {t('Новый вопрос', 'New question')}
          </button>
        )}
      </div>
      {history.error && <Notice error={history.error} retry={history.refresh} />}
      {history.value?.length === 0 ? (
        <p className="caption">
          {t(
            'Здесь сохранятся вопросы и ответы по этой версии.',
            'Questions and answers for this version will appear here.',
          )}
        </p>
      ) : (
        <div className="qa-list">
          {history.value?.map((h) => (
            <button
              type="button"
              key={h.id}
              aria-current={entry?.id === h.id ? 'page' : undefined}
              disabled={busy}
              onClick={() => navigate(link(h.id))}
            >
              {h.question}
              <small>
                {h.ready ? '' : t('Черновик · ', 'Draft · ')}
                {when(h.time, state.lang)}
              </small>
            </button>
          ))}
        </div>
      )}
    </aside>
  )
}
