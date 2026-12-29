import { CodexSettings } from '../assistant/Codex.tsx'
import { source } from '../core/demo.ts'
import { ProjectEntry } from './Home.tsx'
import { live } from '../projects/api.ts'
import { navigate } from '../projects/library.ts'
import { useDail, Icon, now } from '../ui.tsx'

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
