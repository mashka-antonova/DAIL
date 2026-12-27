import { useLayoutEffect, useRef } from 'react'
import { asMarkdown, makeProtocol, type Protocol } from './core/protocol.ts'
import { current } from './core/state.ts'
import { extraName, stageName, trimLabel } from './core/words.ts'
import { SourceTable } from './Results.tsx'
import { dateText, Icon, now, Table, useDail, useStudy, type Overlay } from './ui.tsx'

function saveDocument(doc: Protocol) {
  const blob = new Blob([asMarkdown(doc)], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.download = doc.fileName
  link.href = url
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function DocumentView({ id }: { id: number }) {
  const { p, state, t } = useStudy()
  const doc = makeProtocol(p, p.runs[id - 1]!, state.lang)
  return (
    <>
      <div className="dialog-intro">
        <span className="caption">{doc.subtitle}</span>
        <button className="primary" onClick={() => saveDocument(doc)}>
          {t('Скачать Markdown', 'Download Markdown')}
          <Icon>↓</Icon>
        </button>
      </div>
      <div className="document">
        {doc.sections.map((section) => (
          <section key={section.title}>
            <h3>{section.title}</h3>
            {section.paragraphs?.map((text, i) => (
              <p key={i}>{text}</p>
            ))}
            {section.table && <Table rows={section.table} label={section.title} />}
          </section>
        ))}
      </div>
    </>
  )
}

function History() {
  const { p, state, t, show } = useStudy()
  return (
    <>
      <p className="caption">
        {t(
          'Каждый запуск открывает свой протокол. Переключение вида и просмотр результатов не считаются запусками.',
          'Each run opens its own report. Switching views or inspecting results does not add a run.',
        )}
      </p>
      {!p.runs.length && <p>{t('Пока нет запусков.', 'No runs yet.')}</p>}
      <div className="history">
        {p.runs.toReversed().map((run) => (
          <button
            key={run.id}
            onClick={() => show({ kind: 'protocol', id: run.id, fromHistory: true })}
          >
            <span className="minor">№ {run.id}</span>
            <b>{stageName(run.step, t)}</b>
            <span className="caption">
              {dateText(state.lang, new Date(run.time), {
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </span>
            <Icon>↗</Icon>
          </button>
        ))}
      </div>
      {!!p.decisions.length && (
        <section>
          <h3>{t('Изменения плана', 'Plan changes')}</h3>
          {p.decisions.toReversed().map((d) => (
            <p key={d.revision}>
              {t('Редакция', 'Revision')} {d.revision} ·{' '}
              {d.choice === 'add'
                ? t('Добавлена проверка без повторов', 'Repeat check added')
                : d.choice === 'remove'
                  ? t('Убрана проверка без повторов', 'Repeat check removed')
                  : trimLabel(d.choice, t)}
            </p>
          ))}
        </section>
      )}
    </>
  )
}

function PlanEditor() {
  const { p, t, send, show } = useStudy()
  const extra = p.plan.includes('extra')
  return (
    <>
      <p className="caption">
        {t('Редакция плана', 'Plan revision')} {p.revision} · {t('Демо', 'Demo')}
      </p>
      <h3>{extraName(t)}</h3>
      <p>
        {t(
          'Эту проверку можно запустить после «Сравнения». Она оставит по одной записи из каждой группы совпадений только в отдельном расчёте. Основной ответ и V1 сохранятся.',
          'You can run this check after Comparison. It keeps one row per matching group in a separate calculation. The baseline and V1 stay unchanged.',
        )}
      </p>
      <div className="actions">
        <button
          className="primary"
          onClick={() => {
            send({ type: 'toggleExtra', time: now() })
            show(null)
          }}
        >
          {extra ? t('Убрать проверку', 'Remove check') : t('Добавить проверку', 'Add check')}
        </button>
        {extra && (
          <button
            className="link"
            onClick={() => {
              send({ type: 'select', step: 'extra' })
              show(null)
            }}
          >
            {t('Открыть этап', 'Open step')} <Icon>→</Icon>
          </button>
        )}
      </div>
    </>
  )
}

export function Dialog({ overlay }: { overlay: Overlay }) {
  const { t, show, state, send } = useDail()
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  useLayoutEffect(() => {
    ref.current!.scrollTop = 0
    ref.current!.querySelector('button')?.focus({ preventScroll: true })
  }, [overlay])
  const p = state.project
  const titles = {
    history: t('История запусков', 'Run history'),
    reset: t('Сбросить пример?', 'Reset example?'),
    plan: t('Изменить план', 'Edit plan'),
  }
  const title =
    overlay.kind === 'protocol'
      ? t('Протокол этапа', 'Step report') + ' · ' + stageName(p!.runs[overlay.id - 1]!.step, t)
      : overlay.kind === 'rows'
        ? overlay.title
        : titles[overlay.kind]
  const back = overlay.kind === 'protocol' && overlay.fromHistory
  const close = () => show(back ? { kind: 'history' } : null)
  return (
    <dialog
      ref={ref}
      className={overlay.kind}
      aria-labelledby="modal-heading"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <div className="dialog-head">
        <h2 id="modal-heading">{title}</h2>
        <button className="outline" onClick={close}>
          {overlay.kind === 'protocol' ? (
            <>
              <Icon>←</Icon>
              {back ? t('К истории', 'History') : t('К этапу', 'Back to step')}
            </>
          ) : (
            <>
              {t('Закрыть', 'Close')}
              <Icon>×</Icon>
            </>
          )}
        </button>
      </div>
      <div className="dialog-body">
        {overlay.kind === 'rows' && p && (
          <>
            <p className="caption">
              {p.source.name} · {p.source.version} ·{' '}
              {t('Демо · номера из исходного файла', 'Demo · original record numbers')}
            </p>
            <SourceTable data={current(p, 'data')!} ids={overlay.ids} />
          </>
        )}
        {overlay.kind === 'protocol' && <DocumentView id={overlay.id} />}
        {overlay.kind === 'history' && <History />}
        {overlay.kind === 'plan' && <PlanEditor />}
        {overlay.kind === 'reset' && (
          <>
            <p>
              {t(
                'Вопрос, план, расчёты и история запусков демопримера будут удалены из этого браузера. Язык, тема и исходный CSV сохранятся.',
                'The question, plan, calculations and demo history will be cleared from this browser. Language, theme and the source CSV stay unchanged.',
              )}
            </p>
            <div className="actions">
              <button className="outline" onClick={close}>
                {t('Отмена', 'Cancel')}
              </button>
              <button
                className="primary"
                onClick={() => {
                  send({ type: 'reset' })
                  show(null)
                }}
              >
                {t('Сбросить пример', 'Reset example')}
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  )
}
