import { useEffect, useState } from 'react'
import { useDail } from '../ui.tsx'
import { get, post, problem, when, type Issue } from '../projects/api.ts'
import { useResource } from '../projects/library.ts'
import { Notice } from '../projects/shared.tsx'
import type { T } from '../core/demo.ts'
import { DeviceLogin } from './DeviceLogin.tsx'
import './assistant.css'

type Config = { enabled: boolean; busy: boolean; probe: string | null; cli?: string; cliError?: string }
export type Info = {
  phase?: 'planning' | 'calculating' | 'reviewing' | 'deepening' | 'interpreting'
  deep?: boolean
  stage?: 'cli' | 'config' | 'auth' | 'isolated' | 'quota' | 'connected' | 'valid'
  cli?: string
  auth?: boolean
  model?: string
  isolated?: boolean
  quota?: boolean
  windows?: { remaining: number; resetsAt: number | null }[]
  tokens?: number
  connected?: boolean
  valid?: boolean
  durationMs?: number
}
export type Status = {
  id: string
  sent?: number
  state: 'checking' | 'thinking' | 'done' | 'error' | 'cancelled'
  error?: string
  info: Info
  time: string
}
export const running = (run?: Status) => run?.state === 'checking' || run?.state === 'thinking'

export function failure(code: string, t: T) {
  const messages: Record<string, string> = {
    cli_missing: t(
      'Не найден Codex для Windows. Проверь установку приложения Codex.',
      'Codex for Windows is missing. Check your installation.',
    ),
    cli_version: t(
      'В этой версии Codex не подтверждена поддержка защищённого сеанса.',
      'This version of Codex lacks verified session controls.',
    ),
    login: t(
      'Войди через ChatGPT по коду устройства в настройках DAIL или в приложении Codex.',
      'Use a device code in DAIL settings or sign in with ChatGPT in Codex.',
    ),
    auth: t(
      'Нужен вход через ChatGPT в Codex. Данные не отправлены.',
      'Sign in with ChatGPT in Codex. Nothing was sent.',
    ),
    provider: t(
      'Не подтверждено прямое подключение Codex к OpenAI. Проверь настройки Codex.',
      'Direct connection to OpenAI could not be verified. Check your Codex settings.',
    ),
    model_unavailable: t(
      'GPT-6.2 Sol с уровнем medium недоступна. Другую модель DAIL не выбирает автоматически.',
      'GPT-6.2 Sol with medium reasoning is unavailable. DAIL does not switch models automatically.',
    ),
    isolation: t(
      'Не удалось подтвердить запрет на доступ к файлам и инструментам. Отправка заблокирована.',
      'Tool and file isolation could not be verified. Sending is blocked.',
    ),
    isolation_notify: t(
      'В сеансе DAIL осталась активна внешняя команда уведомлений Codex. Отправка заблокирована.',
      'An external Codex notification command is still active in this session. Sending is blocked.',
    ),
    isolation_mcp: t(
      'Не удалось отключить внешние подключения Codex для этого сеанса. Отправка заблокирована.',
      'External Codex connections could not be disabled for this session. Sending is blocked.',
    ),
    isolation_instructions: t(
      'В сеанс попали дополнительные инструкции Codex. Отправка заблокирована.',
      'The session inherited additional Codex instructions. Sending is blocked.',
    ),
    isolation_config: t(
      'Не удалось прочитать настройки Codex для безопасного запуска. Продолжи вручную.',
      'Could not read the Codex settings needed for a safe startup. Continue manually.',
    ),
    account_changed: t(
      'Во время запроса изменился аккаунт. Проверь вход в Codex.',
      'Account changed. Check your Codex sign-in.',
    ),
    quota_empty: t(
      'Лимит подписки исчерпан. Дождись обновления или продолжи вручную.',
      'Plan allowance exhausted. Wait for a reset or continue manually.',
    ),
    quota_unknown: t(
      'Не удалось подтвердить доступный лимит подписки. Отправка остановлена.',
      'Could not confirm your plan allowance. Sending stopped.',
    ),
    stopped: t('Запрос отменён.', 'Request stopped.'),
    timeout: t(
      'Время ожидания истекло. Автоматического повтора не будет.',
      'Timed out. No automatic retry.',
    ),
    forbidden: t(
      'Помощник запросил недоступное действие. Оно отклонено.',
      'An unavailable action was requested and blocked.',
    ),
    version_changed: t(
      'Результат устарел. Открой актуальную версию и проверь параметры.',
      'Out of date. Open the current version and review its settings.',
    ),
    interrupted: t('Сеанс прерван при остановке DAIL.', 'Session interrupted when DAIL stopped.'),
    analysis_busy: t(
      'DAIL уже выполняет расчёт. Дождись его завершения.',
      'Another calculation is running. Wait for it to finish.',
    ),
    analysis_failed: t(
      'Не удалось посчитать выбранные показатели. Попробуй упростить вопрос.',
      'The calculation failed. Try a simpler question.',
    ),
    storage: t('Не удалось прочитать данные на компьютере.', 'Could not read the local data.'),
    invalid_reply: t(
      'Ответ не соответствует допустимому формату.',
      'The response did not match the expected format.',
    ),
    unverified: t(
      'Ссылки или числа в ответе не подтверждаются расчётами. Вывод скрыт.',
      'Unsupported numbers or references. The conclusion was withheld.',
    ),
    turn_failed: t(
      'Codex не завершил запрос. Проверь подключение.',
      'Codex did not complete the request. Check the connection.',
    ),
  }
  return (
    messages[code] ??
    t(
      'Подключение недоступно. Проверь Codex или продолжи вручную.',
      'Connection unavailable. Check Codex or continue manually.',
    )
  )
}

export function Limits({ info }: { info: Info }) {
  const { t, state } = useDail()
  if (!info.model && !info.windows?.length && info.tokens == null) return null
  return (
    <div className="ai-usage">
      {info.model && <span>Codex · {info.model}</span>}
      {info.windows?.map((q, i) => (
        <span key={i}>
          {t('Лимит подписки', 'Plan allowance')} {info.windows!.length > 1 ? i + 1 : ''} ·{' '}
          {t('остаток', 'remaining')} {q.remaining}%{' '}
          {q.resetsAt &&
            ' · ' +
              t('обновление ', 'resets ') +
              when(new Date(q.resetsAt * 1000).toISOString(), state.lang)}
        </span>
      ))}
      {info.tokens != null && (
        <span>
          {t('Токенов', 'Tokens')} · {info.tokens.toLocaleString(state.lang)}
        </span>
      )}
    </div>
  )
}

export function useConfig() {
  const config = useResource<Config>('/assistant', (s) => get('/assistant', s))
  useEffect(() => {
    window.addEventListener('dail:config', config.refresh)
    return () => window.removeEventListener('dail:config', config.refresh)
  }, [config.refresh])
  return config
}
export function Consent({ config }: { config: ReturnType<typeof useConfig> }) {
  const { t } = useDail()
  const [issue, fail] = useState<Issue>()
  const [busy, set] = useState(false)
  async function toggle() {
    set(true)
    fail(undefined)
    try {
      await post('/assistant', { enabled: !config.value?.enabled })
      window.dispatchEvent(new Event('dail:config'))
    } catch (e) {
      fail(problem(e))
    } finally {
      set(false)
    }
  }
  return (
    <div className="ai-consent">
      <div className="ai-row">
        <strong>
          {config.value?.enabled
            ? t('ИИ включён · через ChatGPT', 'AI on · via ChatGPT')
            : t('Ручной режим · ИИ отключён', 'Manual mode · AI off')}
        </strong>
        <button className="outline" type="button" disabled={!config.value || busy} onClick={toggle}>
          {config.value?.enabled ? t('Отключить ИИ', 'Disable AI') : t('Включить ИИ', 'Enable AI')}
        </button>
      </div>
      {busy && !config.value?.enabled && (
        <small role="status">
          {t('Проверяю установленную версию Codex…', 'Checking the installed Codex version…')}
        </small>
      )}

      {config.value?.cliError && <p role="alert">{failure(config.value.cliError, t)}</p>}
      <p>
        {t(
          'Одно подтверждение вопроса разрешает аналитику до трёх обращений к Codex. Для каждого следующего нужно отдельное разрешение. Расходуется лимит ChatGPT. Если он закончится во время запроса, могут списаться купленные кредиты.',
          'Each confirmed question allows up to three Codex calls. Each further call needs separate approval. Calls use your ChatGPT allowance. Purchased credits may apply if it runs out during a request.',
        )}
      </p>
      {(issue || config.error) && <Notice error={(issue ?? config.error)!} />}
    </div>
  )
}
function CheckSteps({ run }: { run: Status }) {
  const { t } = useDail()
  const steps = [
    ['cli', 'Codex CLI'],
    ['config', t('Защита при запуске', 'Startup protection')],
    ['auth', t('Вход через ChatGPT', 'ChatGPT sign-in')],
    ['isolated', t('Изоляция сеанса', 'Session isolation')],
    ['quota', t('Лимит доступен', 'Allowance available')],
    ['connected', t('Соединение', 'Connection')],
    ['valid', t('Формат ответа', 'Response format')],
  ] as const
  // The original diagnostics recorded no stage. An isolation failure before
  // sign-in was always raised during configuration validation.
  const stage = run.info.stage ?? (run.error === 'isolation' && !run.info.auth ? 'config' : undefined)
  const reached = steps.findIndex(([key]) => key === stage)
  return (
    <>
      {steps.map(([key, label], index) => {
        const value = key === 'config' ? run.info.auth || reached > index || undefined : run.info[key]
        let result = t('Не подтверждено', 'Unverified')
        if (typeof value === 'string') result = value
        else if (value === true) result = t('Да', 'Yes')
        else if (value === false) result = t('Нет', 'No')
        else if (running(run)) result = '…'
        else if (reached >= 0 && index > reached) result = t('Не проверялось', 'Not checked')
        return (
          <div className="ai-row ai-step" key={key}>
            <span>{label}</span>
            <b>{result}</b>
          </div>
        )
      })}
      {!running(run) && run.sent === 0 && (
        <strong>{t('Вопрос не отправлялся в Codex.', 'No question was sent to Codex.')}</strong>
      )}
      {!running(run) && run.sent === 1 && run.state !== 'done' && (
        <strong>
          {t(
            'Отправка началась и могла израсходовать часть лимита.',
            'Sending started and may have used part of your allowance.',
          )}
        </strong>
      )}
    </>
  )
}

export function CodexSettings() {
  const { t, state } = useDail()
  const config = useConfig()
  const [preview, review] = useState<{ prompt: string; token: string }>()
  const [probe, select] = useState<string>()
  const [run, update] = useState<Status>()
  const [signingIn, setSigningIn] = useState(false)
  const [busy, work] = useState(false)
  const [error, warn] = useState<Issue>()
  const base = '/assistant/test'
  const id = probe ?? config.value?.probe
  useEffect(() => {
    if (!id) return
    const c = new AbortController()
    let timer = 0
    async function read() {
      try {
        const item = await get<Status>(base + '/' + id, c.signal)
        if (c.signal.aborted) return
        update(item)
        if (running(item)) timer = window.setTimeout(read, 380)
      } catch (e) {
        if (!c.signal.aborted) warn(problem(e))
      }
    }
    void read()
    return () => {
      c.abort()
      clearTimeout(timer)
    }
  }, [id])
  async function act(action: 'preview' | 'confirm' | 'stop') {
    work(true)
    warn(undefined)
    try {
      if (action === 'preview') review(await post(base + '-preview', {}))
      if (action === 'confirm' && preview) {
        const result = await post<{ id: string }>(base, { token: preview.token })
        review(undefined)
        update(undefined)
        select(result.id)
      }
      if (action === 'stop') await post(base + '/' + id + '/stop', {})
    } catch (e) {
      warn(problem(e))
    } finally {
      work(false)
    }
  }
  return (
    <section className="ai-settings">
      <h3>{t('Помощник DAIL', 'DAIL assistant')}</h3>
      <p>
        {t(
          'DAIL использует Codex через твой аккаунт ChatGPT. Включение действует до закрытия DAIL и само по себе не отправляет вопрос. Для работы без ИИ в «Анализе» выбери «Ручной расчёт».',
          'DAIL uses Codex with your ChatGPT account. Enabling lasts until DAIL stops and sends no question by itself. Choose Manual calculation in Analysis to work without AI.',
        )}
      </p>
      <Consent config={config} />
      {config.value?.enabled && (
        <DeviceLogin
          disabled={busy || !!preview || running(run)}
          setBusy={setSigningIn}
          failure={failure}
        />
      )}
      {config.value?.cli && !run && (
        <details className="ai-details">
          <summary>{t('Версия Codex', 'Codex version')}</summary>
          <small>{config.value.cli}</small>
        </details>
      )}
      {!preview && !running(run) && (
        <button className="ai-ask" disabled={busy || signingIn} onClick={() => void act('preview')}>
          {t('Проверить подключение', 'Check connection')}
        </button>
      )}
      {preview && (
        <div className="ai-check">
          <strong>
            {t(
              'После подтверждения Codex получит один запрос с учебными данными. Он может израсходовать часть лимита подписки.',
              'One Codex request will be sent. It may use part of your subscription allowance. Only synthetic data will be used.',
            )}
          </strong>
          <details className="ai-details">
            <summary>{t('Точный текст запроса', 'Exact request text')}</summary>
            <pre tabIndex={0}>{preview.prompt}</pre>
          </details>
          {!config.value?.enabled && (
            <p>{t('Для отправки включи ИИ выше.', 'Enable AI above to send.')}</p>
          )}
          <div className="ai-row">
            <button
              className="primary"
              disabled={!config.value?.enabled || busy}
              onClick={() => void act('confirm')}
            >
              {t('Подтвердить и отправить один запрос', 'Confirm and send one request')}
            </button>
            <button onClick={() => review(undefined)}>{t('Отмена', 'Cancel')}</button>
          </div>
        </div>
      )}
      {run && (
        <div className="ai-check" role="status">
          <b>
            {running(run)
              ? t('Проверяется подключение…', 'Checking connection…')
              : run.state === 'done'
                ? t('Подключение подтверждено', 'Connection verified')
                : t('Проверка не завершена', 'Check incomplete')}
          </b>
          <div>{when(run.time, state.lang)}</div>
          {run.error && <p role="alert">{failure(run.error, t)}</p>}
          <CheckSteps run={run} />
          <Limits info={run.info} />
          {run.info.durationMs != null && (
            <span>
              {t('Время проверки', 'Check duration')} · {run.info.durationMs.toLocaleString(state.lang)}
               {t('мс', 'ms')}
            </span>
          )}
          {running(run) && (
            <button className="outline" onClick={() => void act('stop')}>
              {t('Остановить', 'Stop')}
            </button>
          )}
        </div>
      )}
      {!id && (
        <p className="caption">{t('Подключение ещё не проверено.', 'Connection not checked yet.')}</p>
      )}
      {error && <Notice error={error} />}
    </section>
  )
}
