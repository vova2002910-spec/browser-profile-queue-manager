import { useEffect, useState } from 'react'
import type { AppSettings, RangeSec } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'

export function SettingsPage(): JSX.Element {
  const settings = useAppStore((state) => state.settings)
  const refreshSettings = useAppStore((state) => state.refreshSettings)
  const setError = useAppStore((state) => state.setError)
  const [draft, setDraft] = useState<AppSettings | null>(settings)
  const [ping, setPing] = useState<string>('')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    setDraft(settings)
  }, [settings])

  if (!draft) {
    return <div className="text-slate-400">Загрузка настроек…</div>
  }

  const save = async (): Promise<void> => {
    try {
      await window.api.settings.set(draft)
      await refreshSettings()
      setSaved(true)
    } catch (error) {
      setSaved(false)
      setError(error instanceof Error ? error.message : 'Не удалось сохранить настройки')
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Настройки</h1>
        <p className="mt-1 text-sm text-slate-400">
          Локальный API, тайминги и Dry-Run Mode. Лимит одновременных окон зафиксирован: 2.
        </p>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <h2 className="mb-4 text-sm font-medium text-slate-300">Local API</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-sm text-slate-400">
            URL
            <input
              value={draft.apiBaseUrl}
              onChange={(event) => setDraft({ ...draft, apiBaseUrl: event.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            />
          </label>
          <label className="text-sm text-slate-400">
            API Key
            <input
              type="password"
              value={draft.apiKey}
              onChange={(event) => setDraft({ ...draft, apiKey: event.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            />
          </label>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <button
            type="button"
            onClick={() =>
              void window.api.api.ping().then((result) => setPing(result.message)).catch((error: unknown) => {
                setPing(error instanceof Error ? error.message : 'Ping не удался')
              })
            }
            className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
          >
            Проверить API
          </button>
          <span className="text-sm text-slate-400">{ping}</span>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <h2 className="mb-4 text-sm font-medium text-slate-300">Тайминги, секунды</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <RangeFields
            label="Задержка второго слота"
            value={draft.timings.secondSlotStartDelaySec}
            onChange={(secondSlotStartDelaySec) =>
              setDraft({ ...draft, timings: { ...draft.timings, secondSlotStartDelaySec, maxConcurrency: 2 } })
            }
          />
          <RangeFields
            label="Длительность задачи"
            value={draft.timings.taskDurationSec}
            onChange={(taskDurationSec) =>
              setDraft({ ...draft, timings: { ...draft.timings, taskDurationSec, maxConcurrency: 2 } })
            }
          />
          <RangeFields
            label="Пауза после задачи"
            value={draft.timings.postTaskWaitSec}
            onChange={(postTaskWaitSec) =>
              setDraft({ ...draft, timings: { ...draft.timings, postTaskWaitSec, maxConcurrency: 2 } })
            }
          />
          <RangeFields
            label="Охлаждение между парами"
            value={draft.timings.cooldownBetweenPairsSec}
            onChange={(cooldownBetweenPairsSec) =>
              setDraft({ ...draft, timings: { ...draft.timings, cooldownBetweenPairsSec, maxConcurrency: 2 } })
            }
          />
        </div>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <label className="text-sm text-slate-400">
          Regex для импорта profile_id со скриншота
          <input
            value={draft.screenshotIdRegex}
            onChange={(event) => setDraft({ ...draft, screenshotIdRegex: event.target.value })}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100"
          />
        </label>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 space-y-3">
        <label className="flex items-center gap-3 text-sm text-slate-200">
          <input
            type="checkbox"
            checked={draft.verifyProxyBeforeStart}
            onChange={(event) => setDraft({ ...draft, verifyProxyBeforeStart: event.target.checked })}
          />
          Проверять прокси перед запуском профиля
        </label>
        <label className="flex items-center gap-3 text-sm text-slate-200">
          <input
            type="checkbox"
            checked={draft.dryRunMode}
            onChange={(event) => setDraft({ ...draft, dryRunMode: event.target.checked })}
          />
          Dry-Run Mode (по умолчанию включён, без HTTP к Local API)
        </label>
      </div>

      <button
        type="button"
        onClick={() => void save()}
        className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500"
      >
        Сохранить настройки
      </button>
      {saved ? <div className="text-sm text-emerald-300">Настройки сохранены</div> : null}
    </div>
  )
}

function RangeFields({
  label,
  value,
  onChange
}: {
  label: string
  value: RangeSec
  onChange: (value: RangeSec) => void
}): JSX.Element {
  return (
    <div>
      <div className="mb-2 text-sm text-slate-400">{label}</div>
      <div className="grid grid-cols-2 gap-2">
        <input
          type="number"
          value={value.min}
          onChange={(event) => onChange({ ...value, min: Number(event.target.value) })}
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
        />
        <input
          type="number"
          value={value.max}
          onChange={(event) => onChange({ ...value, max: Number(event.target.value) })}
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
        />
      </div>
    </div>
  )
}
