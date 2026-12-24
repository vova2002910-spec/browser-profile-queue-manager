import { useEffect, useState } from 'react'
import { applyScenarioPreset, DEFAULT_SCENARIO, mergeScenarioConfig } from '../../../shared/scenario'
import type { AppSettings, CheckSessionConfig, ScenarioConfig, TaskStep, TaskStepType } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'

const STEP_TYPES: TaskStepType[] = ['goto', 'checkSession', 'waitForSelector', 'click', 'wait', 'pauseForManual']

function newStep(type: TaskStepType): TaskStep {
  return {
    id: `step-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    type,
    url: type === 'goto' ? 'https://www.facebook.com/' : undefined,
    selector: type === 'waitForSelector' || type === 'click' ? '[role="main"]' : undefined,
    timeoutMs: type === 'waitForSelector' || type === 'click' ? 15000 : undefined,
    minMs: type === 'wait' ? 800 : undefined,
    maxMs: type === 'wait' ? 1600 : undefined,
    message: type === 'pauseForManual' ? 'Подтвердите экран вручную' : undefined
  }
}

function lines(value: string[]): string {
  return value.join('\n')
}

function parseLines(value: string): string[] {
  return value
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)
}

export function ScenarioPage(): JSX.Element {
  const settings = useAppStore((state) => state.settings)
  const refreshSettings = useAppStore((state) => state.refreshSettings)
  const setError = useAppStore((state) => state.setError)
  const [draft, setDraft] = useState<ScenarioConfig>(mergeScenarioConfig(settings?.scenario))
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    if (settings?.scenario) {
      setDraft(mergeScenarioConfig(settings.scenario))
    }
  }, [settings?.scenario])

  const update = (patch: Partial<ScenarioConfig>): void => {
    setDraft((current) => ({ ...current, ...patch, presetId: patch.presetId ?? 'custom' }))
    setSaved(false)
  }

  const applyPreset = (presetId: 'session-warmup' | 'manual-confirm'): void => {
    setDraft((current) => applyScenarioPreset(presetId, current))
    setSaved(false)
  }

  const save = async (): Promise<void> => {
    if (!settings) {
      return
    }
    try {
      const next: AppSettings = { ...settings, scenario: { ...draft, presetId: draft.presetId } }
      await window.api.settings.set(next)
      await refreshSettings()
      setSaved(true)
    } catch (error) {
      setSaved(false)
      setError(error instanceof Error ? error.message : 'Не удалось сохранить сценарий')
    }
  }

  const updateStep = (id: string, patch: Partial<TaskStep>): void => {
    update({
      steps: draft.steps.map((step) => (step.id === id ? { ...step, ...patch } : step)),
      presetId: 'custom'
    })
  }

  const moveStep = (index: number, delta: number): void => {
    const next = [...draft.steps]
    const target = index + delta
    if (target < 0 || target >= next.length) {
      return
    }
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    update({ steps: next, presetId: 'custom' })
  }

  const updateCheck = (key: keyof CheckSessionConfig, value: string): void => {
    update({
      checkSession: { ...draft.checkSession, [key]: parseLines(value) },
      presetId: 'custom'
    })
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Конструктор сценариев</h1>
        <p className="mt-1 text-sm text-slate-400">
          Шаги выполняются только в уже открытых профилях из белого списка, после подключения через ws.puppeteer.
          Автологин, перебор паролей и массовый обход профилей не выполняются. Лимит слотов: 2.
        </p>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 space-y-4">
        <label className="flex items-center gap-3 text-sm text-slate-200">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(event) => update({ enabled: event.target.checked, presetId: draft.presetId })}
          />
          Выполнять сценарий после открытия профиля
        </label>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => applyPreset('session-warmup')}
            className={`rounded-lg px-3 py-2 text-sm ${
              draft.presetId === 'session-warmup' ? 'bg-sky-600 text-white' : 'border border-slate-700 text-slate-200'
            }`}
          >
            Пресет A: Проверка и прогрев сессии
          </button>
          <button
            type="button"
            onClick={() => applyPreset('manual-confirm')}
            className={`rounded-lg px-3 py-2 text-sm ${
              draft.presetId === 'manual-confirm' ? 'bg-sky-600 text-white' : 'border border-slate-700 text-slate-200'
            }`}
          >
            Пресет B: Ручное подтверждение на целевом экране
          </button>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-sm text-slate-400">
            Название
            <input
              value={draft.name}
              onChange={(event) => update({ name: event.target.value, presetId: draft.presetId })}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            />
          </label>
          <label className="text-sm text-slate-400">
            Таймаут шагов, мс
            <input
              type="number"
              value={draft.defaultTimeoutMs}
              onChange={(event) => update({ defaultTimeoutMs: Number(event.target.value), presetId: draft.presetId })}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            />
          </label>
          <label className="text-sm text-slate-400">
            URL пресета B
            <input
              value={draft.targetUrl}
              onChange={(event) => update({ targetUrl: event.target.value, presetId: draft.presetId })}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100"
            />
          </label>
          <label className="text-sm text-slate-400">
            Целевой селектор пресета B
            <input
              value={draft.targetSelector}
              onChange={(event) => update({ targetSelector: event.target.value, presetId: draft.presetId })}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100"
            />
          </label>
          <label className="text-sm text-slate-400">
            Пауза min, мс
            <input
              type="number"
              value={draft.pauseMinMs}
              onChange={(event) => update({ pauseMinMs: Number(event.target.value), presetId: draft.presetId })}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            />
          </label>
          <label className="text-sm text-slate-400">
            Пауза max, мс
            <input
              type="number"
              value={draft.pauseMaxMs}
              onChange={(event) => update({ pauseMaxMs: Number(event.target.value), presetId: draft.presetId })}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            />
          </label>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-slate-300">Шаги</h2>
          <div className="flex flex-wrap gap-2">
            {STEP_TYPES.map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => update({ steps: [...draft.steps, newStep(type)], presetId: 'custom' })}
                className="rounded-md border border-slate-700 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
              >
                + {type}
              </button>
            ))}
          </div>
        </div>
        {draft.steps.map((step, index) => (
          <div key={step.id} className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-medium text-white">
                {index + 1}. {step.type}
              </div>
              <div className="flex gap-2">
                <button type="button" className="text-xs text-slate-400" onClick={() => moveStep(index, -1)}>
                  вверх
                </button>
                <button type="button" className="text-xs text-slate-400" onClick={() => moveStep(index, 1)}>
                  вниз
                </button>
                <button
                  type="button"
                  className="text-xs text-rose-300"
                  onClick={() => update({ steps: draft.steps.filter((item) => item.id !== step.id), presetId: 'custom' })}
                >
                  удалить
                </button>
              </div>
            </div>
            {step.type === 'goto' ? (
              <input
                value={step.url ?? ''}
                onChange={(event) => updateStep(step.id, { url: event.target.value })}
                placeholder="URL с {uid} и {name}"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100"
              />
            ) : null}
            {step.type === 'waitForSelector' || step.type === 'click' ? (
              <div className="grid gap-2 md:grid-cols-2">
                <input
                  value={step.selector ?? ''}
                  onChange={(event) => updateStep(step.id, { selector: event.target.value })}
                  placeholder="CSS-селектор"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100"
                />
                <input
                  type="number"
                  value={step.timeoutMs ?? draft.defaultTimeoutMs}
                  onChange={(event) => updateStep(step.id, { timeoutMs: Number(event.target.value) })}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                />
                <label className="flex items-center gap-2 text-sm text-slate-300">
                  <input
                    type="checkbox"
                    checked={Boolean(step.scrollIntoView)}
                    onChange={(event) => updateStep(step.id, { scrollIntoView: event.target.checked })}
                  />
                  scrollIntoView
                </label>
                {step.type === 'click' ? (
                  <label className="flex items-center gap-2 text-sm text-slate-300">
                    <input
                      type="checkbox"
                      checked={Boolean(step.force)}
                      onChange={(event) => updateStep(step.id, { force: event.target.checked })}
                    />
                    force
                  </label>
                ) : null}
              </div>
            ) : null}
            {step.type === 'wait' ? (
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  value={step.minMs ?? draft.pauseMinMs}
                  onChange={(event) => updateStep(step.id, { minMs: Number(event.target.value) })}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                />
                <input
                  type="number"
                  value={step.maxMs ?? draft.pauseMaxMs}
                  onChange={(event) => updateStep(step.id, { maxMs: Number(event.target.value) })}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                />
              </div>
            ) : null}
            {step.type === 'pauseForManual' ? (
              <input
                value={step.message ?? ''}
                onChange={(event) => updateStep(step.id, { message: event.target.value })}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              />
            ) : null}
            {step.type === 'checkSession' ? (
              <div className="text-xs text-slate-500">
                Только обнаружение логина или чекпоинта. Сценарий профиля останавливается, очередь продолжается.
              </div>
            ) : null}
          </div>
        ))}
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <h2 className="mb-4 text-sm font-medium text-slate-300">Правила checkSession</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <ListField
            label="Селекторы логина"
            value={lines(draft.checkSession.loginSelectors)}
            onChange={(value) => updateCheck('loginSelectors', value)}
          />
          <ListField
            label="Фразы логина"
            value={lines(draft.checkSession.loginPhrases)}
            onChange={(value) => updateCheck('loginPhrases', value)}
          />
          <ListField
            label="URL логина"
            value={lines(draft.checkSession.loginUrlIncludes)}
            onChange={(value) => updateCheck('loginUrlIncludes', value)}
          />
          <ListField
            label="Селекторы чекпоинта"
            value={lines(draft.checkSession.checkpointSelectors)}
            onChange={(value) => updateCheck('checkpointSelectors', value)}
          />
          <ListField
            label="Фразы чекпоинта"
            value={lines(draft.checkSession.checkpointPhrases)}
            onChange={(value) => updateCheck('checkpointPhrases', value)}
          />
          <ListField
            label="URL чекпоинта"
            value={lines(draft.checkSession.checkpointUrlIncludes)}
            onChange={(value) => updateCheck('checkpointUrlIncludes', value)}
          />
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void save()}
          className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500"
        >
          Сохранить сценарий
        </button>
        <button
          type="button"
          onClick={() => {
            setDraft(structuredClone(DEFAULT_SCENARIO))
            setSaved(false)
          }}
          className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-200"
        >
          Сбросить
        </button>
        {saved ? <span className="text-sm text-emerald-300">Сценарий сохранён</span> : null}
      </div>
    </div>
  )
}

function ListField({
  label,
  value,
  onChange
}: {
  label: string
  value: string
  onChange: (value: string) => void
}): JSX.Element {
  return (
    <label className="text-sm text-slate-400">
      {label}
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={4}
        className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
      />
    </label>
  )
}
