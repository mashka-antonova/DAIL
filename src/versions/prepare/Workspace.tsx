import { useState, useRef } from 'react'
import { type Dataset, type Issue, post, problem } from '../../projects/api.ts'
import { navigate } from '../../projects/library.ts'
import { Notice } from '../../projects/shared.tsx'
import type { Run } from '../../quality/types.ts'
import type { Action } from '../actions.ts'
import { type Preview, type Created, outdated } from './model.ts'
import { Plan } from './Plan.tsx'
import { PreviewDetails } from './PreviewDetails.tsx'
import { Recommendations } from './Recommendations.tsx'
import { useCopy } from './useCopy.ts'

export function Workspace({
  data,
  base,
  table,
  run,
}: {
  data: Dataset
  base: string
  table: string
  run: Run | null
}) {
  const { t } = useCopy()
  const [actions, setActions] = useState<Action[]>([])
  const [preview, setPreview] = useState<Preview>()
  const [created, publish] = useState<Created>()
  const [error, warn] = useState<Issue>()
  const [busy, mark] = useState<'preview' | 'apply' | 'cancel'>()
  const [cancelled, announce] = useState(false)
  const working = useRef(false)
  const applyKey = useRef('')
  const panel = useRef<HTMLDivElement>(null)
  const previews = base + '/previews'
  const changed = preview && (preview.changedHeaders > 0 || preview.changedCells > 0)
  const valid = !outdated(error)
  function edit(next: Action[]) {
    if (working.current) return
    setActions(next)
    announce(false)
    if (valid) warn(undefined)
  }
  async function send(mode: 'preview' | 'apply' | 'cancel', clear = false) {
    if (working.current) return
    working.current = true
    mark(mode)
    warn(undefined)
    announce(false)
    try {
      if (mode === 'preview') {
        const result = await post<Preview>(previews, {
          actions,
          epoch: data.epoch,
          sourceRunId: run?.id,
        })
        // One idempotency key per preview, including retries after a lost response.
        applyKey.current = crypto.randomUUID()
        setPreview(result)
      } else if (preview) {
        const path = previews + '/' + preview.id
        if (mode === 'apply') {
          publish(await post<Created>(path + '/apply', { key: applyKey.current }))
        } else {
          await post(path + '/cancel' + (clear ? '?reject=true' : ''), {})
          if (clear) {
            setActions([])
            announce(true)
          }
          setPreview(undefined)
        }
      }
    } catch (e) {
      warn(problem(e))
    } finally {
      working.current = false
      mark(undefined)
      requestAnimationFrame(() => {
        panel.current?.focus({ preventScroll: true })
        panel.current?.scrollIntoView({ block: 'start' })
      })
    }
  }
  return (
    <div className="prep-work" ref={panel} tabIndex={-1}>
      {error && <Notice error={error} />}
      {error?.code === 'preview_expired' ? (
        <div className="prep-tools">
          <button
            type="button"
            className="outline"
            disabled={!!busy}
            onClick={() => void send('preview')}
          >
            {t('Обновить предпросмотр', 'Refresh preview')}
          </button>
          <button
            type="button"
            className="link"
            disabled={!!busy}
            onClick={() => {
              setPreview(undefined)
              warn(undefined)
            }}
          >
            {t('К плану', 'Back to plan')}
          </button>
        </div>
      ) : (
        !valid && (
          <div className="prep-tools">
            <button type="button" className="outline" onClick={() => navigate(table)}>
              {t('Вернуться к текущей версии', 'Return to current version')}
            </button>
            <button type="button" className="link" onClick={() => window.location.reload()}>
              {t('Обновить страницу', 'Reload page')}
            </button>
          </div>
        )
      )}
      {created ? (
        <div className="paper prep-saved">
          <h2 role="status">
            {t('Сохранена версия', 'Saved version')} <span>{created.version}</span>
          </h2>
          <p>
            {t('Основа', 'Source')} · V{created.parentId}.{' '}
            {t(
              'Все предыдущие версии доступны в истории таблицы.',
              'Previous versions are available in the table history.',
            )}
          </p>
          {created.sourceRunId && (
            <p className="caption">
              {t(
                'Чтобы повторить аудит, открой «Качество данных» и нажми «Проверить по прежним правилам».',
                'To repeat the audit, open Data quality and run it using the previous settings.',
              )}
            </p>
          )}
          <div className="prep-tools">
            <button type="button" className="primary" onClick={() => navigate(table + '/analysis')}>
              {t('Анализировать', 'Analyze')} {created.version} →
            </button>
            <button type="button" className="outline" onClick={() => navigate(table + '/compare')}>
              {t('Сравнить версии', 'Compare versions')}
            </button>
            <button type="button" className="link" onClick={() => navigate(table)}>
              {t('К таблице', 'Back to table')}
            </button>
          </div>
        </div>
      ) : preview ? (
        <div className="paper prep-preview">
          <div className="prep-tools">
            <h2>{changed ? t('До / После', 'Before / After') : t('Изменений нет', 'No changes')}</h2>
            <button
              type="button"
              className="link"
              disabled={!!busy || !valid}
              onClick={() => void send('cancel')}
            >
              {t('Изменить действия', 'Edit actions')}
            </button>
          </div>
          {changed ? (
            <PreviewDetails data={data} preview={preview} base={base} warn={warn} key={preview.id} />
          ) : (
            <p className="caption">
              {t(
                'Значения и названия уже совпадают. Новая версия не потребуется.',
                'The values and names already match. No new version is needed.',
              )}
            </p>
          )}
          <div className="prep-tools prep-next">
            <button
              type="button"
              className="outline"
              disabled={!!busy || !valid}
              onClick={() => void send('cancel', true)}
            >
              {t('Отменить', 'Cancel')}
            </button>
            {changed && (
              <button
                type="button"
                className="primary"
                disabled={!!busy || !valid}
                onClick={() => void send('apply')}
              >
                {busy === 'apply'
                  ? t('Сохранение…', 'Saving…')
                  : t('Применить и сохранить', 'Apply and save')}
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {cancelled && (
            <p role="status" className="caption">
              {t(
                'Предпросмотр отменён. Версия осталась прежней.',
                'Preview cancelled. The original version is unchanged.',
              )}
            </p>
          )}
          {busy === 'preview' && (
            <p role="status" className="caption">
              {t('Проверяю изменения по всей таблице…', 'Checking changes across the entire table…')}
            </p>
          )}
          <div className="prep-grid">
            <section className="prep-suggestions">
              <h2>{t('Рекомендации', 'Suggestions')}</h2>
              <Recommendations
                run={run}
                actions={actions}
                add={(a) => edit([...actions, a])}
                disabled={!!busy || !valid}
              />
            </section>
            <Plan
              data={data}
              run={run}
              actions={actions}
              change={edit}
              preview={() => void send('preview')}
              busy={!!busy || !valid}
            />
          </div>
        </>
      )}
    </div>
  )
}
