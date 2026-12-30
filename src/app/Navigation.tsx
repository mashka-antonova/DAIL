import { useState } from 'react'
import { status, type Page } from '../core/state.ts'
import { stageName } from '../core/words.ts'
import type { T } from '../core/demo.ts'
import { Icon, now, useDail, useStudy } from '../ui.tsx'
import { navigate } from '../projects/library.ts'
import { live } from '../projects/api.ts'
import { toolPath } from '../tools/routes.ts'

export const statusLabel = (key: ReturnType<typeof status>, t: T) =>
  ({
    planned: t('Запланирован', 'Planned'),
    ready: t('Готов к запуску', 'Ready to run'),
    done: t('Готов', 'Complete'),
    stale: t('Устарел', 'Outdated'),
  })[key]

function Plan() {
  const { p, send, t, show } = useStudy()
  return (
    <nav className="steps" aria-label={t('План исследования', 'Research plan')}>
      <div className="minor">
        {t('План', 'Plan')} · {t('Демо', 'Demo')}
      </div>
      {p.plan.map((step, index) => {
        const progress = status(p, step)
        return (
          <button
            key={step}
            onClick={() => send({ type: 'select', step })}
            className={progress}
            aria-current={p.selected === step ? 'step' : undefined}
          >
            <span className="number" aria-hidden="true">
              {progress === 'done' ? '✓' : String(index + 1).padStart(2, '0')}
            </span>
            <span>
              {stageName(step, t)}
              <small>{statusLabel(progress, t)}</small>
            </span>
          </button>
        )
      })}
      <button className="edit-plan" onClick={() => show({ kind: 'plan' })}>
        <Icon>☷</Icon>
        {t('Изменить план', 'Edit plan')}
      </button>
    </nav>
  )
}

export function Navigation() {
  const { state, send, t, library } = useDail()
  const [open, setOpen] = useState(false)
  const section = library.section
  const pageShown =
    library.screen === 'tools'
      ? 'tools'
      : section === 'analysis' || section === 'study'
        ? 'analysis'
        : library.screen
          ? library.screen === 'import'
            ? 'sources'
            : 'projects'
          : state.page
  const study = pageShown === 'study' && state.mode === 'research'
  const go = (page: Page, icon: string, label: string) => (
    <button
      onClick={() => send({ type: 'page', page })}
      aria-current={pageShown === page ? 'page' : undefined}
    >
      <Icon>{icon}</Icon>
      {label}
    </button>
  )
  return (
    <aside
      className={`rail${study ? ' with-plan' : ''}${open ? ' open' : ''}`}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setOpen(false)
          document.getElementById('menu')?.focus()
        }
      }}
      onClick={(e) => {
        if ((e.target as Element).closest('button:not(.mobile)')) setOpen(false)
      }}
    >
      <button
        className="signature"
        onClick={() => send({ type: 'page', page: 'home' })}
        aria-label="DAIL"
      >
        <span className="monogram" aria-hidden="true">
          <i />
          <i />
          <i />
          <b />
        </span>
        DAIL
      </button>
      <button id="menu" className="mobile" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Icon>≡</Icon>
        {study ? t('План', 'Plan') : t('Меню', 'Menu')}
      </button>
      <nav className="places" aria-label={t('Разделы', 'Navigation')}>
        {go('home', study ? '←' : '⌂', t('Главная', 'Home'))}
        {!study && (
          <>
            {go('projects', '▤', t('Проекты', 'Projects'))}
            {library.screen === 'project' && library.id && library.table && (
              <button
                type="button"
                onClick={() => {
                  if (pageShown !== 'analysis')
                    navigate('project/' + library.id + '/' + library.table + '/analysis')
                }}
                aria-current={pageShown === 'analysis' ? 'page' : undefined}
              >
                <Icon>▥</Icon>
                {t('Анализ данных', 'Data analysis')}
              </button>
            )}
            {live && (
              <button
                type="button"
                onClick={() => navigate(toolPath(library.id, library.table))}
                aria-current={pageShown === 'tools' ? 'page' : undefined}
              >
                <Icon>◈</Icon>
                {t('Инструменты', 'Tools')}
              </button>
            )}
            {go('sources', '◫', t('Источники', 'Data sources'))}
          </>
        )}
      </nav>
      {study ? (
        <Plan />
      ) : (
        <div className="pins">
          <div className="minor">{live ? t('Учебный пример', 'Demo') : t('Закреплено', 'Pinned')}</div>
          <button
            onClick={() => send({ type: 'open', time: now() })}
            aria-current={pageShown === 'study' ? 'page' : undefined}
          >
            <span className="pin" />
            {t('Купоны', 'Coupons')}
          </button>
        </div>
      )}
      <div className="railgap" />
      <div className="railend">
        {go('settings', '⚙', t('Настройки', 'Settings'))}
        {go('help', '?', t('Справка', 'Help'))}
      </div>
    </aside>
  )
}
