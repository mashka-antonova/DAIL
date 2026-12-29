import './styles.css'
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import csv from './data/coupons_demo.csv?raw'
import { initial, reducerFor, restore, storageKey, type Action } from './core/state.ts'
import { translate } from './core/demo.ts'
import { Toolbar } from './app/Toolbar.tsx'
import { Context, type Overlay } from './ui.tsx'
import { Navigation } from './app/Navigation.tsx'
import { Home } from './app/Home.tsx'
import { OtherPage } from './app/OtherPage.tsx'
import { Study } from './demo/Study.tsx'
import { Dialog } from './demo/Dialog.tsx'
import { live } from './projects/api.ts'
import { navigate, useLibrary } from './projects/library.ts'
import { ProjectArea } from './projects/Projects.tsx'

const root = document.getElementById('dail-solstice')!
const reducer = reducerFor(csv)
function loadState() {
  try {
    return { state: restore(localStorage.getItem(storageKey)), error: false }
  } catch {
    return { state: initial, error: true }
  }
}
const loaded = loadState()

function App() {
  const [state, dispatch] = useReducer(reducer, loaded.state)
  const library = useLibrary()
  const preserveUnreadable = useRef(loaded.error)
  function send(action: Action) {
    if (live && action.type === 'page' && (action.page === 'projects' || action.page === 'sources')) {
      navigate(action.page === 'projects' ? 'projects' : 'import')
      return
    }
    if (['page', 'open', 'example', 'attach', 'start', 'reset', 'select'].includes(action.type))
      navigate('')
    if (action.type === 'reset') preserveUnreadable.current = false
    dispatch(action)
  }
  const [overlay, show] = useState<Overlay | null>(null)
  const [storageError, setStorageError] = useState(loaded.error)
  const main = useRef<HTMLElement>(null)
  const t = translate(state.lang)

  useLayoutEffect(() => {
    document.documentElement.lang = root.lang = state.lang
    document.title = t('DAIL · Исследование данных', 'DAIL · Data research')
  }, [state.lang])

  useEffect(() => {
    if (preserveUnreadable.current) return
    try {
      localStorage.setItem(storageKey, JSON.stringify(state))
      setStorageError(false)
    } catch {
      setStorageError(true)
    }
  }, [state])

  useLayoutEffect(() => {
    window.scrollTo(0, 0)
    main.current?.focus({ preventScroll: true })
  }, [library.path, state.page, state.project?.selected, state.page === 'study' && state.mode])

  return (
    <Context.Provider value={{ state, send, show, library }}>
      <div className="shell" data-dark={state.dark}>
        <Navigation />
        <main className="surface" ref={main} tabIndex={-1}>
          <Toolbar />
          {storageError && (
            <div role="alert" className="storage-warning">
              {t(
                'Не удалось открыть локальное хранилище. Прогресс останется до закрытия страницы. Можно сбросить пример в настройках.',
                'Cannot access saved progress. Changes last only until you leave this page. You can reset the example in Settings.',
              )}
            </div>
          )}
          {library.screen ? (
            <ProjectArea />
          ) : state.page === 'home' ? (
            <Home />
          ) : state.page === 'study' ? (
            <Study />
          ) : (
            <OtherPage />
          )}
        </main>
        {overlay && <Dialog overlay={overlay} />}
      </div>
    </Context.Provider>
  )
}
createRoot(root).render(<App />)
