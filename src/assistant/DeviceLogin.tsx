import { useEffect, useRef, useState } from 'react'
import { useDail } from '../ui.tsx'
import { post, problem, type Issue } from '../projects/api.ts'
import { Notice } from '../projects/shared.tsx'
import type { T } from '../core/demo.ts'

type Status =
  | { state: 'checking' | 'cancelled' | 'existing' | 'signed_in' }
  | { state: 'waiting'; code: string }
  | { state: 'error'; error: string }

type Attempt = { id?: string; timer?: number }
const base = '/assistant/device/'

function cancel(attempt: Attempt) {
  window.clearTimeout(attempt.timer)
  if (attempt.id) {
    // The local server also times out abandoned attempts.
    void post(base + 'cancel', { id: attempt.id }).catch(() => undefined)
  }
}

export function DeviceLogin({
  disabled,
  setBusy,
  failure,
}: {
  disabled: boolean
  setBusy: (busy: boolean) => void
  failure: (code: string, t: T) => string
}) {
  const { t } = useDail()
  const [status, show] = useState<Status>()
  const [error, warn] = useState<Issue>()
  const pending = useRef<Attempt | undefined>(undefined)
  const running = status?.state === 'checking' || status?.state === 'waiting'
  useEffect(() => {
    return () => {
      if (pending.current) {
        cancel(pending.current)
        pending.current = undefined
        setBusy(false)
      }
    }
  }, [setBusy])

  function finish() {
    pending.current = undefined
    setBusy(false)
  }
  async function start() {
    if (pending.current || disabled) return
    const attempt: Attempt = {}
    pending.current = attempt
    setBusy(true)
    warn(undefined)
    show({ state: 'checking' })
    async function read() {
      if (pending.current !== attempt) return
      try {
        const result = await post<Status>(base + 'status', { id: attempt.id })
        if (pending.current !== attempt) return
        show(result)
        if (result.state === 'checking' || result.state === 'waiting') {
          attempt.timer = window.setTimeout(read, 1000)
        } else finish()
      } catch (e) {
        if (pending.current === attempt) {
          cancel(attempt)
          finish()
          show(undefined)
          warn(problem(e))
        }
      }
    }
    try {
      const result = await post<{ id: string }>(base + 'start', { confirm: true })
      attempt.id = result.id
      if (pending.current !== attempt) cancel(attempt)
      else await read()
    } catch (e) {
      if (pending.current === attempt) {
        finish()
        show(undefined)
        warn(problem(e))
      }
    }
  }
  function stop() {
    if (pending.current) cancel(pending.current)
    finish()
    show({ state: 'cancelled' })
  }

  return (
    <div className="ai-consent">
      <div className="ai-row">
        <b>{t('Вход через ChatGPT', 'ChatGPT sign-in')}</b>
        {running ? (
          <button type="button" className="outline" onClick={stop}>
            {t('Отменить вход', 'Cancel sign-in')}
          </button>
        ) : (
          <button type="button" className="outline" onClick={() => void start()} disabled={disabled}>
            {t('Войти по коду устройства', 'Sign in with a device code')}
          </button>
        )}
      </div>
      {status?.state === 'waiting' ? (
        <div role="status">
          <p>
            {t('Открой ', 'Open ')}
            <a
              href="https://auth.openai.com/codex/device"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: 'var(--violet)', overflowWrap: 'anywhere' }}
            >
              auth.openai.com/codex/device
            </a>
            {t(' и введи этот одноразовый код.', ' and enter this one-time code.')}
          </p>
          <p>
            <strong dir="ltr">
              <code style={{ fontSize: '1.4em' }}>{status.code}</code>
            </strong>
          </p>
          <p>
            {t(
              'Никому не сообщай код. Оставь настройки открытыми. DAIL ждёт подтверждения до пяти минут.',
              'Never share the code. Keep Settings open. DAIL waits up to five minutes for confirmation.',
            )}
          </p>
        </div>
      ) : status?.state === 'checking' ? (
        <p role="status">{t('Проверяю вход в Codex…', 'Checking Codex sign-in…')}</p>
      ) : status?.state === 'signed_in' || status?.state === 'existing' ? (
        <p role="status">
          {status.state === 'existing'
            ? t('Вход в ChatGPT уже выполнен. ', 'Already signed in with ChatGPT. ')
            : t('Вход через ChatGPT выполнен. ', 'Signed in with ChatGPT. ')}
          {t('Лимит проверим перед запросом.', 'The allowance is checked before each request.')}
        </p>
      ) : (
        <p>
          {t(
            'Если ты уже вошла в Codex через ChatGPT, пропусти этот шаг. Codex сохранит вход на этом устройстве. Вопросы при входе не отправляются.',
            'Skip this step if you already use ChatGPT in Codex. Codex saves your sign-in on this device. No questions are sent during sign-in.',
          )}
        </p>
      )}
      {status?.state === 'cancelled' && <p role="status">{t('Вход отменён.', 'Sign-in cancelled.')}</p>}
      {status?.state === 'error' && (
        <p role="alert">
          {status.error === 'device'
            ? t(
                'Не удалось завершить вход. В настройках безопасности ChatGPT проверь, разрешён ли вход по коду устройства. Также можно войти в приложении Codex.',
                'Sign-in failed. Check whether device-code login is enabled in ChatGPT security settings. You can also sign in through Codex.',
              )
            : failure(status.error, t)}
        </p>
      )}
      {error && <Notice error={error} />}
    </div>
  )
}
