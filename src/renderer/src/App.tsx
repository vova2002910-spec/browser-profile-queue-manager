import { Activity, ArrowLeftRight, ListTodo, ScrollText, Settings, Shield, Workflow } from 'lucide-react'
import { useEffect } from 'react'
import { ConverterPage } from './pages/Converter'
import { DashboardPage } from './pages/Dashboard'
import { LogsPage } from './pages/Logs'
import { ProfilesPage } from './pages/Profiles'
import { QueuePage } from './pages/Queue'
import { ScenarioPage } from './pages/Scenario'
import { SettingsPage } from './pages/Settings'
import { bindLiveEvents, useAppStore, type PageId } from './store/useAppStore'

const NAV: Array<{ id: PageId; label: string; icon: typeof Activity }> = [
  { id: 'dashboard', label: 'Панель', icon: Activity },
  { id: 'profiles', label: 'Профили', icon: Shield },
  { id: 'converter', label: 'Конвертер', icon: ArrowLeftRight },
  { id: 'scenario', label: 'Сценарий', icon: Workflow },
  { id: 'queue', label: 'Очередь', icon: ListTodo },
  { id: 'logs', label: 'Журнал', icon: ScrollText },
  { id: 'settings', label: 'Настройки', icon: Settings }
]

export default function App(): JSX.Element {
  const page = useAppStore((state) => state.page)
  const setPage = useAppStore((state) => state.setPage)
  const bootstrap = useAppStore((state) => state.bootstrap)
  const error = useAppStore((state) => state.error)
  const setError = useAppStore((state) => state.setError)
  const snapshot = useAppStore((state) => state.snapshot)
  const settings = useAppStore((state) => state.settings)

  useEffect(() => {
    void bootstrap()
    return bindLiveEvents()
  }, [bootstrap])

  return (
    <div className="flex min-h-screen bg-[#070b16] text-slate-100">
      <aside className="flex w-60 flex-col border-r border-slate-800 bg-slate-950/80 p-4">
        <div className="mb-6 px-2">
          <div className="text-xs uppercase tracking-[0.2em] text-sky-400">QA Local</div>
          <div className="mt-1 text-sm font-semibold leading-5 text-white">Profile Queue Manager</div>
        </div>
        <nav className="space-y-1">
          {NAV.map((item) => {
            const Icon = item.icon
            const active = page === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setPage(item.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm ${
                  active ? 'bg-sky-500/15 text-sky-200' : 'text-slate-400 hover:bg-slate-900 hover:text-slate-200'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            )
          })}
        </nav>
        <div className="mt-auto rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-xs text-slate-400">
          <div>Окна: {snapshot?.activeCount ?? 0}/2</div>
          <div className="mt-1">Dry-Run: {settings?.dryRunMode ? 'вкл' : 'выкл'}</div>
        </div>
      </aside>
      <main className="flex-1 overflow-auto p-6">
        {error ? (
          <div className="mb-4 flex items-center justify-between rounded-xl border border-rose-900 bg-rose-950/50 px-4 py-3 text-sm text-rose-200">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} className="text-rose-300">
              закрыть
            </button>
          </div>
        ) : null}
        {page === 'dashboard' ? <DashboardPage /> : null}
        {page === 'profiles' ? <ProfilesPage /> : null}
        {page === 'converter' ? <ConverterPage /> : null}
        {page === 'scenario' ? <ScenarioPage /> : null}
        {page === 'queue' ? <QueuePage /> : null}
        {page === 'logs' ? <LogsPage /> : null}
        {page === 'settings' ? <SettingsPage /> : null}
      </main>
    </div>
  )
}
