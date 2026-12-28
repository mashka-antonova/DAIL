import { useEffect, useRef, useState } from 'react'
import { useDail } from '../ui.tsx'
import { get, post, problem, type Dataset, type Issue } from '../projects/api.ts'
import { useResource } from '../projects/library.ts'
import { Notice } from '../projects/shared.tsx'
import { baseFor, useLog } from '../assistant/Ask.tsx'
import { failure, running, useConfig, Limits, type Status } from '../assistant/Codex.tsx'
import type { T } from '../core/demo.ts'
import type { Draft } from './types.ts'
import { requestId } from './open.ts'
import './agent.css'

type Preview = {
  blocked: boolean
  localRanking?: boolean
  matchedText?: string
  warnings?: string[]
  prompt: string
  reviewPrompt?: string
  interpretationPrompt?: string
  token: string
  payload: {
    question: string
    rankLimit?: number
    columns: {
      id: string
      title?: string
      type: string
      description?: string
      unit?: string
      role?: string
      semantic_type?: string
    }[]
    facts: { metric: string; value: number }[]
    previous?: { filtered: boolean }
    task: 'structure' | 'analysis'
  }
}

type Props = {
  data: Dataset
  draft: Draft
  onResult: (entry: Draft) => void
  onEdit: () => void
  onManual?: () => void
}

function blockedReason({ warnings = [], matchedText }: Preview, t: T) {
  if (warnings.includes('tooLong'))
    return t(
      'Сократи вопрос или описания полей в словаре. Вместе они слишком длинные.',
      'Shorten the question or the field descriptions in the dictionary. Together they are too long.',
    )
  if (warnings.includes('numbers'))
    return t(
      'В вопросе есть число, которое может быть значением из таблицы. Размер рейтинга можно указать как «топ-3». Числовые условия задай на компьютере.',
      'A number in your question may be a table value. For rankings, try “top 3”. Set numeric filters locally.',
    )
  if (warnings.includes('cells') && matchedText)
    return (
      <>
        <bdi>«{matchedText}»</bdi>{' '}
        {t(
          'совпадает со значением из таблицы. Замени этот фрагмент или задай условие на компьютере.',
          'matches a value in your table. Rephrase this part or set a filter locally.',
        )}
      </>
    )
  if (warnings.includes('cells'))
    return t(
      'Часть вопроса или описания совпала со значением из таблицы. Попробуй спросить о группах без конкретных значений.',
      'Part of the question or a description matches a cell. Try asking about groups without naming individual values.',
    )
  if (warnings.includes('headers'))
    return t(
      'Название поля в вопросе не удалось скрыть. Опиши задачу своими словами без точного названия столбца.',
      'A field name in the question could not be hidden. Describe the task without the exact column name.',
    )
  if (warnings.includes('sensitive'))
    return t(
      'В вопросе могут быть личные сведения, название файла или проекта. Убери их и попробуй снова.',
      'The question may contain personal details, a file name or a project name. Remove those and try again.',
    )
  if (warnings.includes('unsafeMeaning'))
    return t(
      'В словаре проверь описания, разрешённые для ИИ. В них могут быть личные сведения.',
      'Check the dictionary descriptions shared with AI. They may contain personal information.',
    )
  return t(
    'DAIL не смог проверить текст для отправки. Переформулируй вопрос или выполни расчёт на компьютере.',
    'DAIL could not verify the text for sharing. Rephrase your question or run a local calculation.',
  )
}

function progress(run: Status | undefined, t: T) {
  if (!run) return t('Проверяю данные…', 'Checking data…')
  if (run.state === 'checking') return t('Проверяю подключение…', 'Checking connection…')
  switch (run.info.phase) {
    case 'reviewing':
      return t('Помощник решает, что ещё стоит проверить…', 'Deciding whether more checks are needed…')
    case 'deepening':
      return t('DAIL выполняет дополнительные проверки…', 'Running additional checks…')
    case 'interpreting':
      return t(
        'Помощник изучает результаты и готовит ответ…',
        'Interpreting results and writing your answer…',
      )
    case 'calculating':
      return t(
        'DAIL проверяет данные и считает показатели…',
        'Checking the data and calculating metrics…',
      )
    default:
      return t('Помощник выбирает проверки и показатели…', 'Selecting checks and metrics…')
  }
}

function overview(payload: Preview['payload'], interpret: boolean, deep: boolean, t: T) {
  if (payload.rankLimit)
    return t(
      'Помощник выберет поля и объяснит, как сравнить позиции. DAIL составит рейтинг на компьютере.',
      'The assistant will select fields and explain the ranking metric. DAIL will calculate the ranking locally.',
    )
  if (payload.task === 'structure')
    return t(
      'Помощник опишет столбцы и предложит, что означает одна строка. DAIL проверит пропуски и повторы на компьютере.',
      'The assistant will describe the columns and suggest what one row represents. DAIL will check for missing values and duplicates locally.',
    )
  if (deep)
    return t(
      'Помощник изучит первые результаты и, если нужно, назначит дополнительные проверки. DAIL выполнит их на компьютере.',
      'The assistant will review the first results and request more checks if needed. DAIL will run them on your computer.',
    )
  if (interpret)
    return t(
      'Помощник выберет проверки и объяснит результат. DAIL проведёт расчёты на компьютере.',
      'The assistant will select checks, DAIL will run them locally, and the assistant will explain the results.',
    )
  return t(
    'Помощник выберет показатели. DAIL посчитает их по этой версии и откроет отчёт.',
    'The assistant will select metrics. DAIL will calculate them on this version and open your report.',
  )
}

export function AgentReview({ data, draft, onResult, onEdit, onManual }: Props) {
  const {
    t,
    library,
    state: { lang },
  } = useDail()
  const base = baseFor(library.id!, data)
  const path = base + '/questions/' + draft.id
  const config = useConfig()
  const log = useLog(data, draft.id)
  const latest = log.value?.runs.filter((r) => r.purpose === 'report').at(-1)
  const active = running(latest)
  const [titles, share] = useState(true)
  const [explain, setExplain] = useState(true)
  const [explore, setExplore] = useState(true)
  const remaining = log.value ? log.value.limit - log.value.used : 0
  const requestInsight = explain && remaining >= 2
  const canDeepen = requestInsight && log.value?.used === 0 && !draft.source.startsWith('dictionary')
  const [busy, wait] = useState('')
  const [error, warn] = useState<Issue>()
  const [cli, issue] = useState('')
  const request = {
    purpose: 'report',
    titles,
    interpret: requestInsight,
    deep: canDeepen && explore,
    context: {
      taskId: draft.id,
      section: 'analysis',
      question: draft.question,
      lang,
      groups: ['size'],
      withMeaning: true,
    },
  }
  const done = latest?.state === 'done' && latest.reply?.kind === 'report'
  const clarification = latest?.reply?.clarification
  const preview = useResource<Preview>(
    log.value && !active && !done && !clarification ? JSON.stringify(request) : '',
    (s) => post<Preview>(base + '/agent-preview', request, s),
  )
  const p = preview.value
  // The server identifies ranking requests during preview. Only one call is
  // needed to choose the fields and metric. Labels and totals stay local.
  const ranking = !!p?.payload.rankLimit
  const body = ranking ? { ...request, interpret: false, deep: false } : request
  const { interpret, deep } = body
  const enabled = config.value?.enabled
  const ready = useResource<Draft>(done ? path : '', (s) => get(path, s))
  const callback = useRef(onResult)
  useEffect(() => {
    callback.current = onResult
  }, [onResult])
  useEffect(() => {
    if (ready.value?.result) callback.current(ready.value)
  }, [ready.value])
  async function act(what: 'confirm' | 'stop' | 'local' | 'extend') {
    if (busy) return
    warn(undefined)
    issue('')
    const id = requestId()
    wait(what === 'local' ? id : what)
    try {
      if (what === 'stop' && latest) await post(base + '/agent-runs/' + latest.id + '/stop', {})
      if (what === 'extend') await post(base + '/investigations/' + draft.id + '/extend', {})
      if (what === 'local') {
        const answer = await post<Draft>(path + '/local', { epoch: data.epoch, requestId: id })
        callback.current(answer)
        return
      }
      if (what === 'confirm' && p?.token) {
        if (!enabled) {
          const result = await post<{ enabled: boolean; cliError?: string }>('/assistant', {
            enabled: true,
          })
          window.dispatchEvent(new Event('dail:config'))
          if (!result.enabled) {
            issue(result.cliError ?? 'cli_missing')
            return
          }
        }
        await post(base + '/agent-runs', { ...body, token: p.token })
      }
      log.refresh()
    } catch (e) {
      warn(problem(e))
      if (what === 'confirm') preview.refresh()
    } finally {
      wait('')
    }
  }
  const actionError = error ?? config.error ?? log.error
  const local =
    !draft.reason || draft.source.startsWith('dictionary') || p?.payload.task === 'structure'
  const fallback = (
    <div className="qa-actions">
      {local ? (
        <button type="button" className="outline" disabled={!!busy} onClick={() => void act('local')}>
          {t('Посчитать без ИИ', 'Run without AI')}
        </button>
      ) : (
        onManual && (
          <button type="button" className="outline" onClick={onManual} disabled={!!busy}>
            {t('Настроить расчёт', 'Set up calculation')}
          </button>
        )
      )}
      <button type="button" className="link" disabled={!!busy} onClick={onEdit}>
        {draft.source === 'dictionary_ai'
          ? t('Отмена', 'Cancel')
          : t('Изменить вопрос', 'Edit question')}
      </button>
    </div>
  )
  if (done)
    return ready.error ? (
      <Notice error={ready.error} retry={ready.refresh} />
    ) : (
      <p role="status">{t('Открываю отчёт…', 'Opening report…')}</p>
    )
  if (clarification)
    return (
      <div className="qa-review">
        <b>{t('Помощник уточняет', 'One clarification')}</b>
        <p>{clarification}</p>
        {fallback}
      </div>
    )
  if (active || busy.length === 32)
    return (
      <div className="qa-review" role="status">
        <strong>{progress(active ? latest : undefined, t)}</strong>
        <div className="qa-actions">
          <button
            type="button"
            className="outline"
            onClick={() =>
              active
                ? void act('stop')
                : void post(base + '/questions/' + busy + '/stop', {}).catch((e) => warn(problem(e)))
            }
          >
            {t('Остановить', 'Stop')}
          </button>
          {active && log.value && (
            <small className="caption">
              {t('Обращения к ИИ', 'AI calls')} · {log.value.used} /{' '}
              {latest?.info.deep ? 3 : log.value.limit}
            </small>
          )}
        </div>
        {actionError && <Notice error={actionError} />}
      </div>
    )
  if (p?.localRanking)
    return (
      <section className="qa-review">
        <p>
          {t(
            'DAIL может составить рейтинг по каждой группе на компьютере. Вопрос в Codex не отправляется.',
            'DAIL can calculate a ranking for each group on your computer without sending the question to Codex.',
          )}
        </p>
        <div className="qa-actions">
          <button
            type="button"
            className="primary qa-local-ranking"
            disabled={!!busy}
            onClick={() => void act('local')}
          >
            {t('Показать рейтинг', 'Show ranking')}
          </button>
          <button type="button" className="link" disabled={!!busy} onClick={onEdit}>
            {t('Изменить вопрос', 'Edit question')}
          </button>
        </div>
        {actionError && <Notice error={actionError} />}
      </section>
    )
  const fields = p?.payload.columns ?? []
  const shared = fields.filter((c) => c.title).map((c) => c.title)
  const problemCode = cli || latest?.error
  return (
    <section className="qa-review">
      {problemCode && (
        <div role="alert" className="qa-note">
          <strong>{t('Отчёт ещё не готов. ', 'No report yet. ')}</strong>
          {failure(problemCode, t)}
          {latest && <Limits info={latest.info} />}
        </div>
      )}
      {actionError && (
        <Notice
          error={actionError}
          retry={() => {
            config.refresh()
            log.refresh()
          }}
        />
      )}
      {preview.error ? (
        <Notice error={preview.error} retry={preview.refresh} />
      ) : !p || !log.value ? (
        <p role="status">{t('Проверяю, что можно отправить…', 'Checking what can be shared…')}</p>
      ) : p.blocked ? (
        <p className="qa-note qa-blocked" role="alert">
          <strong>{t('Ничего не отправлено. ', 'Nothing was sent. ')}</strong>
          {blockedReason(p, t)}
        </p>
      ) : (
        <>
          <strong>{overview(p.payload, interpret, deep, t)}</strong>
          <div className="qa-packet">
            <p>
              {draft.source === 'dictionary_ai'
                ? t(
                    'В Codex уйдут задание на описание таблицы, типы полей',
                    'Codex will receive a request to describe the table, field types',
                  )
                : t(
                    'В Codex уйдут вопрос, типы полей',
                    'Codex will receive your question, field types',
                  )}
              {p.payload.facts.length ? t(' и размер таблицы', ' and table size') : ''}
              {fields.some((c) => c.description || c.role || c.unit || c.semantic_type)
                ? t(', разрешённые описания из словаря', ', approved dictionary descriptions')
                : ''}
              {p.payload.previous
                ? t(
                    ' и параметры прошлого расчёта без значений фильтров',
                    ' and previous settings without filter values',
                  )
                : ''}
              .{' '}
              {t('Строки и файл останутся на компьютере.', 'Rows and the file stay on your computer.')}
            </p>
            {draft.source !== 'dictionary_ai' && p.payload.question !== draft.question && (
              <p>
                {t('Вопрос для Codex', 'Question for Codex')} · {p.payload.question}
              </p>
            )}
            {p.payload.previous?.filtered && (
              <p>
                {t(
                  'Для всех показателей сохранятся условия отбора из прошлого расчёта.',
                  'All measures will keep your previous filters.',
                )}
              </p>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={titles}
                disabled={!!busy}
                onChange={(e) => share(e.target.checked)}
              />
              {t('Передать названия столбцов', 'Share column names')}
              {titles && ' · ' + shared.length + t(' из ', ' of ') + fields.length}
            </label>
            {shared.length > 0 && <div className="qa-titles">{shared.join(' · ')}</div>}
            {p.warnings?.includes('unsafeMeaning') && (
              <p>
                {t(
                  'DAIL скрыл часть описаний из словаря, чтобы не передать личные сведения.',
                  'DAIL withheld some descriptions to avoid sharing private details.',
                )}
              </p>
            )}
            {!ranking && remaining >= 2 && (
              <label className="check">
                <input
                  type="checkbox"
                  className="qa-interpret"
                  checked={interpret}
                  disabled={!!busy}
                  onChange={(e) => setExplain(e.target.checked)}
                />
                {t('Получить вывод ИИ по результатам', 'Get AI interpretation of results')}
              </label>
            )}
            {!ranking && canDeepen && (
              <label className="check">
                <input
                  type="checkbox"
                  className="qa-deep"
                  checked={deep}
                  disabled={!!busy}
                  onChange={(e) => setExplore(e.target.checked)}
                />
                {t('Углубить анализ при необходимости', 'Go deeper if needed')}
              </label>
            )}
            {ranking ? (
              <p>
                {t(
                  'Названия групп, позиции рейтинга и итоговые значения останутся на компьютере.',
                  'Group names, ranked items and results stay on your computer.',
                )}
              </p>
            ) : interpret ? (
              <p>
                {p.payload.task === 'structure' &&
                  t(
                    'DAIL сообщит, какие поля вместе отличают каждую строку. Сами коды останутся на компьютере. ',
                    'DAIL will share which fields uniquely identify each row. Actual codes stay on your computer. ',
                  )}
                {t(
                  'Для вывода Codex получит те же сведения и сводные показатели без названий групп и значений фильтров. DAIL может скрыть часть групп. Группы, где меньше пяти строк, скрыты всегда.',
                  'For interpretation, Codex receives the same information and aggregates without group names or filter values. Some groups may be hidden, including groups with fewer than five rows.',
                )}
              </p>
            ) : (
              remaining > 0 && (
                <p>
                  {remaining === 1 &&
                    t(
                      'По этому вопросу остался один запрос. ',
                      'One request remains for this question. ',
                    )}
                  {t(
                    'Результаты расчётов останутся на компьютере. ИИ не будет их объяснять.',
                    'Calculation results stay local without AI interpretation.',
                  )}
                </p>
              )
            )}
            <details>
              <summary>{t('Что получит Codex', 'What Codex will receive')}</summary>
              <p>{t('Модель', 'Model')} · GPT-6.2 Sol · medium</p>
              <pre tabIndex={0}>
                {p.prompt}
                {deep &&
                  p.reviewPrompt &&
                  '\n\n' +
                    t('Шаблон второго запроса', 'Second request template') +
                    '\n' +
                    p.reviewPrompt}
                {interpret &&
                  p.interpretationPrompt &&
                  '\n\n' +
                    (deep
                      ? t(
                          'Шаблон третьего запроса при дополнительных проверках',
                          'Third request template if more checks are needed',
                        )
                      : t('Шаблон второго запроса', 'Second request template')) +
                    '\n' +
                    p.interpretationPrompt}
              </pre>
            </details>
          </div>
          <p className="caption">
            {(!ranking || log.value.used > 0) && (
              <>
                {t('Обращения к ИИ', 'AI calls')} · {log.value.used} / {deep ? 3 : log.value.limit}
                .{' '}
              </>
            )}
            {remaining > 0 &&
              (deep
                ? t(
                    'Ты подтверждаешь до трёх запросов. Третий понадобится только после дополнительных расчётов. ',
                    'You approve up to three requests. A third is only needed after additional calculations. ',
                  )
                : interpret
                  ? t('Ты подтверждаешь до двух запросов. ', 'You approve up to two requests. ')
                  : t('Ты подтверждаешь один запрос. ', 'You approve one request. '))}
            {t(
              'Каждый расходует лимит ChatGPT. Если лимит закончится, возможен расход купленных кредитов.',
              'Each uses your ChatGPT allowance. Purchased credits may apply if it runs out.',
            )}
          </p>
          <div className="qa-actions">
            {remaining <= 0 ? (
              <button
                type="button"
                className="outline"
                disabled={!!busy}
                onClick={() => void act('extend')}
              >
                {t('Разрешить ещё один запрос', 'Allow one more request')}
              </button>
            ) : (
              <button
                type="button"
                className="primary"
                disabled={!!busy || !config.value || !p.token}
                onClick={() => void act('confirm')}
              >
                {busy
                  ? t('Отправляю…', 'Sending…')
                  : enabled
                    ? t('Подтвердить и отправить', 'Confirm and send')
                    : t('Включить ИИ и отправить', 'Enable AI and send')}
              </button>
            )}
          </div>
        </>
      )}
      {fallback}
    </section>
  )
}
