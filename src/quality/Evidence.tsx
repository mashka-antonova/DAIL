import { Ask } from '../assistant/Ask.tsx'
import { useEffect, useRef, useState } from 'react'
import { useDail } from '../ui.tsx'
import { when } from '../projects/api.ts'
import type { Run, Tab } from './types.ts'
import { label, advice } from './words.ts'
import { useNumbers } from './Charts.tsx'
import { section } from './findings.ts'
import { DecisionForm } from './review/DecisionForm.tsx'
import { Condition } from './review/Condition.tsx'
import { Rows, type Focus } from './review/Rows.tsx'

type Props = {
  run: Run
  base: string
  focus: Focus
  close: () => void
  update: (r: Run) => void
  configure: (tab: Tab) => void
  start: () => void
  busy: boolean
}

export function Evidence(props: Props) {
  const { run, base, focus, close, update, configure, start, busy } = props
  const { t, state } = useDail()
  const { fraction } = useNumbers()
  const dialog = useRef<HTMLDialogElement>(null)
  const f = run.findings.find((item) => item.id === focus.id)
  const details = f && advice(f, t)
  const [shown, show] = useState(!f)
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog ref={dialog} className="dq-modal" onCancel={close} aria-labelledby="dq-title">
      <div className="dq-tools">
        <p className="minor" title={run.id}>
          {run.data.name} · {run.data.version} · {when(run.time, state.lang)}
        </p>
        <button className="outline" onClick={close}>
          {t('Закрыть', 'Close')} ×
        </button>
      </div>
      <h2 id="dq-title">{f ? label(f.code, t) : focus.title}</h2>
      {f && (
        <Ask
          section="finding"
          auditId={run.id}
          findingId={f.id}
          detail={label(f.code, t)}
          columnId={f.columns.length === 1 ? 'c' + f.columns[0] : undefined}
          missing={['missing', 'space', 'token', 'empty', 'highMissing', 'emptyColumn'].includes(
            f.code,
          )}
        />
      )}
      {f && details && (
        <>
          <div className="dq-tools">
            <span className={'dq-tag ' + f.severity}>{label(f.severity, t)}</span>
            <b>{f.code !== 'header' && fraction(f.count, f.total)}</b>
            <span>{label(f.status ?? 'review', t)}</span>
            {f.repeated && <small>{t('Также в предыдущем запуске', 'Also in previous run')}</small>}
          </div>
          <p>{f.columns.map((i) => run.data.columns[i]).join(' · ')}</p>
          {f.previous && (
            <p className="caption">
              {t('Предыдущее решение', 'Previous decision')} · {label(f.previous.status, t)} ·{' '}
              <span title={f.previous.runId}>{when(f.previous.time, state.lang)}</span>
            </p>
          )}
          <Condition run={run} f={f} />
          <div className="dq-advice">
            {details.map((x, i) => (
              <div key={i}>
                <b>
                  {
                    [
                      t('Возможная причина', 'Possible cause'),
                      t('Влияние', 'Impact'),
                      t('Что проверить', 'Next check'),
                    ][i]
                  }
                </b>
                <p>{x}</p>
              </div>
            ))}
          </div>
          <div className="dq-tools">
            {!!f.count && (
              <button className="outline" onClick={() => show(!shown)}>
                {shown ? t('Скрыть записи', 'Hide records') : t('Показать записи', 'Show records')}
              </button>
            )}
            <button className="link" onClick={() => configure(section(f))}>
              {t('Настроить проверку', 'Configure check')}
            </button>
            <button
              className="link"
              disabled={busy}
              onClick={() => {
                close()
                start()
              }}
            >
              {t('Повторить аудит', 'Run audit again')}
            </button>
          </div>
        </>
      )}
      {shown && <Rows base={base} run={run} focus={focus} />}
      {f && <DecisionForm run={run} base={base} update={update} f={f} />}
    </dialog>
  )
}
