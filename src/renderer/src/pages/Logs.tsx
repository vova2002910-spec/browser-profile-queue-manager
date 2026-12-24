import { useMemo, useState } from 'react'
import type { LogLevel } from '../../../shared/types'
import { StatusBadge } from '../components/StatusBadge'
import { useAppStore } from '../store/useAppStore'

export function LogsPage(): JSX.Element {
  const logs = useAppStore((state) => state.logs)
  const refreshLogs = useAppStore((state) => state.refreshLogs)
  const setError = useAppStore((state) => state.setError)
  const [tab, setTab] = useState<'live' | 'guard'>('live')
  const [level, setLevel] = useState<LogLevel | 'ALL'>('ALL')
  const [search, setSearch] = useState('')

  const visible = useMemo(() => {
    return logs.filter((entry) => {
      if (tab === 'guard' && entry.level !== 'GUARD_BLOCK' && entry.level !== 'BLOCKED_BY_ALLOWLIST') return false
      if (tab === 'live' && level !== 'ALL' && entry.level !== level) return false
      if (search && !`${entry.message} ${entry.profileId ?? ''} ${entry.category}`.toLowerCase().includes(search.toLowerCase())) {
        return false
      }
      return true
    })
  }, [logs, tab, level, search])

  const exportLogs = async (format: 'json' | 'csv'): Promise<void> => {
    try {
      const filter = tab === 'guard' ? { search: search || 'BLOCKED_BY_ALLOWLIST', limit: 5000 } : { level, search, limit: 5000 }
      const content = await window.api.logs.export(format, filter)
      const blob = new Blob([content], { type: format === 'json' ? 'application/json' : 'text/csv' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `queue-logs.${format}`
      link.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Экспорт не удался')
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">Журнал</h1>
          <p className="mt-1 text-sm text-slate-400">Live-события очереди и отдельная вкладка блокировок BLOCKED_BY_ALLOWLIST.</p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void exportLogs('json')}
            className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
          >
            Экспорт JSON
          </button>
          <button
            type="button"
            onClick={() => void exportLogs('csv')}
            className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
          >
            Экспорт CSV
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setTab('live')}
          className={`rounded-lg px-3 py-1.5 text-sm ${tab === 'live' ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'}`}
        >
          Live
        </button>
        <button
          type="button"
          onClick={() => setTab('guard')}
          className={`rounded-lg px-3 py-1.5 text-sm ${tab === 'guard' ? 'bg-fuchsia-600 text-white' : 'bg-slate-800 text-slate-300'}`}
        >
          ALLOWLIST
        </button>
        {tab === 'live' ? (
          <select
            value={level}
            onChange={(event) => setLevel(event.target.value as LogLevel | 'ALL')}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100"
          >
            <option value="ALL">Все уровни</option>
            <option value="INFO">INFO</option>
            <option value="WARN">WARN</option>
            <option value="ERROR">ERROR</option>
            <option value="GUARD_BLOCK">GUARD_BLOCK</option>
            <option value="BLOCKED_BY_ALLOWLIST">BLOCKED_BY_ALLOWLIST</option>
          </select>
        ) : null}
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Поиск"
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100"
        />
        <button
          type="button"
          onClick={() => void refreshLogs({ limit: 500 })}
          className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-200"
        >
          Обновить
        </button>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-800">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-900 text-slate-400">
            <tr>
              <th className="px-4 py-3">Время</th>
              <th className="px-4 py-3">Уровень</th>
              <th className="px-4 py-3">Категория</th>
              <th className="px-4 py-3">Профиль</th>
              <th className="px-4 py-3">Сообщение</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((entry) => (
              <tr key={entry.id} className="border-t border-slate-800 bg-slate-950/60">
                <td className="px-4 py-3 font-mono text-xs text-slate-400">
                  {new Date(entry.timestamp).toLocaleString('ru-RU')}
                </td>
                <td className="px-4 py-3">
                  <StatusBadge value={entry.level} />
                </td>
                <td className="px-4 py-3 text-slate-300">{entry.category}</td>
                <td className="px-4 py-3 font-mono text-xs text-slate-400">{entry.profileId ?? '—'}</td>
                <td className="px-4 py-3 text-slate-200">{entry.message}</td>
              </tr>
            ))}
            {visible.length === 0 ? (
              <tr>
                <td className="px-4 py-6 text-slate-500" colSpan={5}>
                  Записей нет.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  )
}
