import { Artwork } from './Artwork.tsx'
import { source } from './core/demo.ts'
import { stageName } from './core/words.ts'
import { ErrorMessage, Icon, Modes, dateText, now, useDail } from './ui.tsx'
import { live } from './projects/api.ts'
import { Recent, NewProjectLink } from './projects/Projects.tsx'

function ProjectEntry() {
  const { state, send, t } = useDail()
  const p = state.project
  const fmt = (d: Date) => dateText(state.lang, d, { day: 'numeric', month: 'long', year: 'numeric' })
  const date = p && new Date(p.updated)
  const dateLabel = date && (fmt(date) === fmt(new Date()) ? t('Сегодня', 'Today') : fmt(date))
  return (
    <button className="entry" onClick={() => send({ type: 'open', time: now() })}>
      <Artwork kind="thumb" dark={state.dark} />
      <span>
        <span className="bold">{t('Эффективность купонов', 'Coupon performance')}</span>
        <span className="sub">
          {p
            ? p.latest.conclusion
              ? t('Ответ готов', 'Answer ready')
              : stageName(p.selected, t)
            : t('Качество данных', 'Data quality')}{' '}
          · {t('Демо', 'Demo')}
        </span>
      </span>
      <time dateTime={p?.updated}>{dateLabel || t('Пример', 'Example')}</time>
      <Icon>↗</Icon>
    </button>
  )
}

export function Home() {
  const { state, send, t } = useDail()
  const quick = state.mode === 'quick'
  const placeholder = quick
    ? t('Что ты хочешь узнать из файла?', 'What would you like to know about the file?')
    : t(
        'Например, почему в декабре снизился средний чек?',
        'For example, why did average basket value fall in December?',
      )
  function start() {
    if (!state.attached) send({ type: 'page', page: 'sources' })
    else send({ type: 'start', time: now() })
  }
  return (
    <div className="landing">
      <div className="hero">
        <Artwork kind="mountains" dark={state.dark} />
        <h1>
          {t('Что сегодня', 'What shall we')}
          <br />
          <em>{t('исследуем?', 'explore today?')}</em>
        </h1>
      </div>
      <div className="composer">
        <Modes />
        <textarea
          rows={2}
          maxLength={400}
          value={state.draft}
          aria-label={t('Вопрос к данным', 'Your question')}
          placeholder={placeholder}
          onChange={(event) => send({ type: 'draft', value: event.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) start()
          }}
        />
        <div className="controls">
          {(live || !state.attached) && (
            <button className="secondary" onClick={() => send({ type: 'page', page: 'sources' })}>
              <Icon>＋</Icon>
              {t('Добавить данные', 'Add data')}
            </button>
          )}
          {state.attached ? (
            <button
              className="loaded"
              aria-label={t('Убрать пример', 'Remove sample')}
              onClick={() => send({ type: 'detach' })}
            >
              <Icon>▦</Icon>
              {source.name} · {t('Демо', 'Demo')}
              <Icon>×</Icon>
            </button>
          ) : (
            <button className="sample" onClick={() => send({ type: 'example' })}>
              {t('Взять пример', 'Try an example')}
            </button>
          )}
          <span className="spacer" />
          <button className="primary" onClick={start}>
            {quick ? t('Получить ответ', 'Get answer') : t('Составить план', 'Build a plan')}
            <Icon>→</Icon>
          </button>
        </div>
        <ErrorMessage />
      </div>
      <div className="recent">
        <div className="listtitle">
          <h2>{t('Недавние проекты', 'Recent projects')}</h2>
          {live && <NewProjectLink />}
          <button onClick={() => send({ type: 'page', page: 'projects' })}>
            {t('Все проекты', 'All projects')}
            <Icon>→</Icon>
          </button>
        </div>
        {live && <Recent />}
        <ProjectEntry />
      </div>
    </div>
  )
}

export function OtherPage() {
  const { state, send, show, t } = useDail()
  const page = state.page
  return (
    <section className="more">
      <button className="back" onClick={() => send({ type: 'page', page: 'home' })}>
        <Icon>←</Icon>
        {t('На главную', 'Home')}
      </button>
      {page === 'projects' && (
        <>
          <h2>{t('Проекты', 'Projects')}</h2>
          <ProjectEntry />
        </>
      )}
      {page === 'sources' && (
        <>
          <h2>{t('Добавить данные', 'Add data')}</h2>
          <p className="copy">
            {t(
              'Открыт автономный демопример. Для своих CSV и сохранённых проектов запусти DAIL.cmd в папке DAIL.',
              'You opened the offline demo. For personal CSV files and saved projects, run DAIL.cmd in the DAIL folder.',
            )}
          </p>
          <button className="source" onClick={() => send({ type: 'attach' })}>
            <Icon>▦</Icon>
            {source.name} · {source.version} · {t('Демо', 'Demo')}
            <Icon>＋</Icon>
          </button>
        </>
      )}
      {page === 'settings' && (
        <>
          <h2>{t('Настройки', 'Settings')}</h2>
          <p className="copy">
            {t(
              'Язык, тема и прогресс демопримера сохраняются в этом браузере. Сброс примера не затрагивает проекты с твоими CSV.',
              'Language, theme and demo progress are stored in this browser. Resetting the example leaves your CSV projects intact.',
            )}
          </p>
          <label className="check">
            <input type="checkbox" checked={state.hints} onChange={() => send({ type: 'hints' })} />
            {t('Показывать рекомендации в исследовании', 'Show recommendations in research')}
          </label>
          <div className="bar">
            <button className="outline" onClick={() => show({ kind: 'reset' })}>
              {t('Сбросить пример', 'Reset example')}
            </button>
            {state.project && (
              <button className="primary" onClick={() => send({ type: 'open', time: now() })}>
                {t('Вернуться в проект', 'Return to project')}
                <Icon>→</Icon>
              </button>
            )}
          </div>
        </>
      )}
      {page === 'help' && (
        <>
          <h2>{t('Как начать', 'Getting started')}</h2>
          {live && (
            <p className="copy">
              {t(
                'Выбери «Добавить данные» или «Новый проект». Проверь первые записи и сохрани CSV. В таблице открой «Качество данных» → «Запустить аудит». В разделе «Подготовка» выбери действия, посмотри изменения и сохрани новую версию. Её можно сравнить с исходной и скачать как CSV. План исследования и быстрый ответ пока работают на примере купонов.',
                'Choose Add data or New project. Review the first records and save the CSV. In your table, choose Data quality → Run audit. In Preparation, select actions, preview changes and save a new version. You can compare it with the original and export it as a CSV. Research plans and quick answers currently use the coupon demo.',
              )}
            </p>
          )}
          <p className="copy">
            {t(
              'Выбери «Взять пример». Чтобы изучить каждый шаг, нажми «Составить план», затем «Запустить этап». Для готовой сводки выбери «Быстрый ответ» и нажми «Получить ответ».',
              'Try the example. Choose Build a plan, then Run step to explore each stage. For a summary, choose Quick answer and Get answer.',
            )}
          </p>
          <p className="copy">
            {t(
              'Нажми на находку или полосу диаграммы, чтобы проверить исходные записи. Каждый запуск сохраняется в истории с отдельным протоколом. Подсказки подготовлены для демо. Подключения к ИИ нет.',
              'Choose a finding or chart bar to inspect source records. History keeps each run with its own report. The demo uses local guidance without AI.',
            )}
          </p>
          <button className="primary" onClick={() => send({ type: 'example' })}>
            {t('Взять пример', 'Try an example')}
            <Icon>→</Icon>
          </button>
        </>
      )}
    </section>
  )
}
