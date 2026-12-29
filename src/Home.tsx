import { Artwork } from './Artwork.tsx'
import { source } from './core/demo.ts'
import { stageName } from './core/words.ts'
import { ErrorMessage, Icon, Modes, dateText, now, useDail } from './ui.tsx'
import { live } from './projects/api.ts'
import { ImportDrafts } from './projects/ImportDrafts.tsx'
import { Recent, NewProjectLink } from './projects/Projects.tsx'
import { CodexSettings } from './assistant/Codex.tsx'
import { PickSource, useSelection } from './assistant/Start.tsx'
import { AnalysisMode, type Mode } from './analysis/AnalysisMode.tsx'
import { preferAssistant, withAssistant } from './analysis/open.ts'
import { useState } from 'react'
import { navigate } from './projects/library.ts'
import { Notice } from './projects/shared.tsx'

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
  const { state, send, t, library } = useDail()
  const sourceChoice = useSelection()
  const { selected } = sourceChoice
  const [mode, setMode] = useState<Mode>(() => (withAssistant() ? 'ai' : 'manual'))
  const [picker, open] = useState(false)
  const available = live && library.items.value?.some((p) => p.tableCount)
  const quick = state.mode === 'quick'
  const placeholder =
    selected && mode === 'study'
      ? t(
          'Например, в каких столбцах есть пропуски?',
          'For example, which columns have missing values?',
        )
      : selected && mode === 'manual'
        ? t(
            'Что посчитать? Например, сумму продаж по регионам',
            'What should we calculate? For example, total sales by region',
          )
        : !selected && quick
          ? t('Что ты хочешь узнать из файла?', 'What would you like to know about the file?')
          : t(
              'Например, почему в декабре снизился средний чек?',
              'For example, why did average basket value fall in December?',
            )
  function start() {
    if (selected) {
      void sourceChoice.start(mode)
      return
    }
    if (available && !state.attached) {
      open(true)
      return
    }
    if (live && !state.attached && state.draft.trim()) {
      navigate('import/question')
      return
    }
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
        {selected ? (
          <AnalysisMode
            mode={mode}
            choose={(next) => {
              if (!sourceChoice.busy) {
                if (next !== 'study') preferAssistant(next === 'ai')
                setMode(next)
              }
            }}
          />
        ) : (
          <Modes />
        )}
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
            <button
              className="secondary"
              onClick={() =>
                live && !state.attached && state.draft.trim()
                  ? navigate('import/question')
                  : send({ type: 'page', page: 'sources' })
              }
            >
              <Icon>＋</Icon>
              {t('Добавить данные', 'Add data')}
            </button>
          )}
          {available && !selected && (
            <button type="button" className="sample" onClick={() => open(true)}>
              {t('Выбрать таблицу', 'Select a table')}
            </button>
          )}
          {selected ? (
            <button
              className="loaded ai-loaded"
              onClick={() => sourceChoice.select()}
              aria-label={
                t('Убрать таблицу ', 'Remove table ') + selected.name + ' · V' + selected.versionId
              }
              title={selected.name}
            >
              <b>{selected.name}</b> · V{selected.versionId} ×
            </button>
          ) : state.attached ? (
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
          <button className="primary" disabled={sourceChoice.busy} onClick={start}>
            {selected
              ? mode === 'ai'
                ? t('К аналитику', 'Ask analyst')
                : mode === 'study'
                  ? t('К проверке', 'Open check')
                  : state.draft.trim()
                    ? t('Получить ответ', 'Get answer')
                    : t('К расчёту', 'Open calculation')
              : quick
                ? t('Получить ответ', 'Get answer')
                : t('Составить план', 'Build a plan')}
            <Icon>→</Icon>
          </button>
        </div>
        <ErrorMessage />
        {sourceChoice.error && <Notice error={sourceChoice.error} />}
      </div>
      {picker && <PickSource choose={sourceChoice.select} close={() => open(false)} />}
      {live && <ImportDrafts />}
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
          {live && <CodexSettings />}
          <h3>{t('Учебный пример', 'Demo example')}</h3>
          <p className="copy">
            {t(
              'Сброс удалит только прогресс в примере с купонами. Твои проекты сохранятся.',
              'Resetting clears progress in the coupon example only. Your own projects are kept.',
            )}
          </p>
          <label className="check">
            <input type="checkbox" checked={state.hints} onChange={() => send({ type: 'hints' })} />
            {t('Показывать подсказки в примере', 'Show hints in the example')}
          </label>
          <div className="bar">
            <button className="outline" onClick={() => show({ kind: 'reset' })}>
              {t('Сбросить пример', 'Reset example')}
            </button>
            {state.project && (
              <button className="primary" onClick={() => send({ type: 'open', time: now() })}>
                {t('Вернуться к примеру', 'Resume example')}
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
            <section className="help-start">
              <h3>{t('Свои данные', 'Your data')}</h3>
              <ol>
                <li>
                  <b>{t('Добавь CSV.', 'Add a CSV.')}</b>{' '}
                  {t(
                    'На главной нажми «Добавить данные» и выбери проект. Для загруженного файла нажми «Выбрать таблицу».',
                    'On the home page choose Add data and pick a project. Use Select a table for an existing file.',
                  )}
                </li>
                <li>
                  <b>{t('Задай вопрос в «Анализе».', 'Ask a question in Analysis.')}</b>{' '}
                  {t(
                    'Спроси «Где выросли продажи?» и подтверди отправку в Codex. Под отчётом можно уточнить вопрос. Для работы без ИИ выбери «Ручной расчёт».',
                    'Ask “Where did sales increase?” and confirm sending to Codex. Follow up below the report. Choose Manual calculation to work without AI.',
                  )}
                </li>
                <li>
                  <b>{t('Если нужно, проверь таблицу.', 'Check your table if needed.')}</b>{' '}
                  {t(
                    'В «Качестве данных» найди пропуски и повторы. В «Подготовке» сохрани исправления и нажми «Анализировать V2».',
                    'Find missing values and duplicates in Data quality. Save changes in Preparation and select Analyze V2.',
                  )}
                </li>
              </ol>
              <p>
                {t(
                  'В «Словаре данных» можно узнать, что означает одна строка. В «Анализе» ИИ видит таблицы проекта. «Ручной расчёт» работает с одной таблицей. В «Пошаговой проверке» можно проверить пропуски, сравнить группы и открыть сохранённые планы.',
                  'Open Data dictionary to learn what a row represents. In Analysis, the AI analyst works across the project. Manual calculation uses one table. Choose Step-by-step check to inspect missing data, compare groups and open saved plans.',
                )}
              </p>
              <div className="bar">
                <button className="primary" onClick={() => navigate('import')}>
                  {t('Добавить данные', 'Add data')} <Icon>→</Icon>
                </button>
                <button className="outline" onClick={() => navigate('projects')}>
                  {t('Мои проекты', 'My projects')}
                </button>
              </div>
            </section>
          )}
          <h3>{t('Учебный пример с купонами', 'Coupon example')}</h3>
          <p className="copy">
            {t(
              'Нажми «Взять пример». Для готовой сводки выбери «Быстрый ответ» → «Получить ответ». Чтобы пройти все шаги, выбери «Исследование» → «Составить план». Пример работает без ИИ.',
              'Choose Try an example. Use Quick answer → Get answer for a summary, or Research → Build a plan to go through each step. The example runs without AI.',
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
