import { Icon, dateText, useDail } from '../ui.tsx'
export function Preferences() {
  const { state, send, t } = useDail()
  return (
    <>
      <div className="theme" role="group" aria-label={t('Тема', 'Theme')}>
        <button aria-pressed={!state.dark} onClick={() => send({ type: 'theme', dark: false })}>
          <Icon>☼</Icon>
          {t('Светлая', 'Light')}
        </button>
        <button aria-pressed={state.dark} onClick={() => send({ type: 'theme', dark: true })}>
          <Icon>☾</Icon>
          {t('Тёмная', 'Dark')}
        </button>
      </div>
      <div className="language" role="group" aria-label={t('Язык', 'Language')}>
        <button
          lang="ru"
          aria-pressed={state.lang === 'ru'}
          onClick={() => send({ type: 'lang', lang: 'ru' })}
        >
          RU
        </button>
        <span aria-hidden="true">/</span>
        <button
          lang="en"
          aria-pressed={state.lang === 'en'}
          onClick={() => send({ type: 'lang', lang: 'en' })}
        >
          EN
        </button>
      </div>
    </>
  )
}

export function Toolbar() {
  const { state } = useDail()
  const date = new Date()
  const day = dateText(state.lang, date, 'weekday')
  return (
    <div className="toolbar">
      <div className="date">
        <span className="day">
          {day[0]?.toUpperCase()}
          {day.slice(1)}
        </span>
        {dateText(state.lang, date, 'day')}
      </div>
      <div className="spacer" />
      <Preferences />
    </div>
  )
}
