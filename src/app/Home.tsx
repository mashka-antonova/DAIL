import { useState } from 'react'
import { type Mode, AnalysisMode } from '../analysis/AnalysisMode.tsx'
import { withAssistant, preferAssistant } from '../analysis/open.ts'
import { Artwork } from './Artwork.tsx'
import { useSelection, PickSource } from '../assistant/Start.tsx'
import { source } from '../core/demo.ts'
import { stageName } from '../core/words.ts'
import { live } from '../projects/api.ts'
import { ImportDrafts } from '../projects/import/ImportDrafts.tsx'
import { navigate } from '../projects/library.ts'
import { NewProjectLink, Recent } from '../projects/ProjectList.tsx'
import { Notice } from '../projects/shared.tsx'
import { useDail, dateText, now, Icon } from '../ui.tsx'
import { Modes, ErrorMessage } from '../demo/controls.tsx'

export function ProjectEntry() {
  const { state, send, t } = useDail()
  const p = state.project
  const fmt = (d: Date) => dateText(state.lang, d, 'date')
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
