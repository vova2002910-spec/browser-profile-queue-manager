import { Pause, Play, Square } from 'lucide-react'
import { useMemo, useState } from 'react'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { SlotCard } from '../components/SlotCard'
import { StatusBadge } from '../components/StatusBadge'
import { useAppStore } from '../store/useAppStore'

function formatMs(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const min = Math.floor(total / 60)
  const sec = total % 60
  return `${min}:${String(sec).padStart(2, '0')}`
}

export function DashboardPage(): JSX.Element {
  const snapshot = useAppStore((state) => state.snapshot)
  const batches = useAppStore((state) => state.batches)
  const settings = useAppStore((state) => state.settings)
  const setError = useAppStore((state) => state.setError)
  const refreshBatches = useAppStore((state) => state.refreshBatches)
  const [confirmStop, setConfirmStop] = useState(false)

  const draftBatches = useMemo(
    () => batches.filter((batch) => batch.status === 'DRAFT'),
    [batches]
  )
  const running = snapshot?.batch && (snapshot.batch.status === 'RUNNING' || snapshot.batch.status === 'PAUSED')

  const runManual = (taskId: string, action: 'continue' | 'skip' | 'close'): void => {
    void window.api.queue
      .manualAction(taskId, action)
      .then((next) => useAppStore.getState().applySnapshot(next))
      .catch((error: unknown) =>
        setError(error instanceof Error ? error.message : 'Не удалось отправить ручное действие')
      )
  }

  const startDraft = async (): Promise<void> => {
    const draft = draftBatches[0]
    if (!draft) {
      setError('Нет черновика партии. Создайте её на странице «Очередь».')
      return
    }
    try {
      const next = await window.api.queue.start(draft.id)
      useAppStore.getState().applySnapshot(next)
      await refreshBatches()
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Не удалось запустить очередь')
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">Панель управления</h1>
          <p className="mt-1 text-sm text-slate-400">
            Локальная очередь профилей. Лимит: 2 окна. Dry-Run {settings?.dryRunMode ? 'включён' : 'выключен'}.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void startDraft()}
            disabled={Boolean(running)}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
          >
            <Play className="h-4 w-4" />
            Старт
          </button>
          <button
            type="button"
            onClick={() =>
              void (snapshot?.paused ? window.api.queue.resume() : window.api.queue.pause()).then((next) =>
                useAppStore.getState().applySnapshot(next)
              )
            }
            disabled={!running}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-500 disabled:opacity-40"
          >
            <Pause className="h-4 w-4" />
            {snapshot?.paused ? 'Продолжить' : 'Пауза'}
          </button>
          <button
            type="button"
            onClick={() => setConfirmStop(true)}
            disabled={!running}
            className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-500 disabled:opacity-40"
          >
            <Square className="h-4 w-4" />
            Emergency Stop
          </button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Kpi label="Партия" value={snapshot?.batch?.name ?? 'нет активной'} />
        <Kpi label="Статус" value={snapshot?.batch?.status ?? 'IDLE'} badge />
        <Kpi label="Активные окна" value={`${snapshot?.activeCount ?? 0} / 2`} />
        <Kpi label="ETA" value={snapshot?.etaSec != null ? `${snapshot.etaSec} с` : '—'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <SlotCard slot={snapshot?.slots[0] ?? emptySlot(0)} onManualAction={runManual} />
        <SlotCard slot={snapshot?.slots[1] ?? emptySlot(1)} onManualAction={runManual} />
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-sm text-slate-400">Барьер пары</div>
            <div className="mt-1 text-lg font-medium text-white">
              {snapshot?.barrier.active
                ? `${labelBarrier(snapshot.barrier.kind)} · пара ${(snapshot.barrier.pairIndex ?? 0) + 1}`
                : 'Барьер не активен'}
            </div>
          </div>
          <div className="font-mono text-2xl text-sky-300">{formatMs(snapshot?.barrier.remainingMs ?? 0)}</div>
        </div>
        <p className="mt-3 text-sm text-slate-500">
          Следующая пара стартует только после закрытия обоих профилей текущей пары и паузы охлаждения.
        </p>
      </div>

      <ConfirmDialog
        open={confirmStop}
        title="Аварийная остановка"
        message="Будут закрыты только активные профили текущего запуска. Остальные задачи партии будут пропущены."
        confirmLabel="Остановить"
        danger
        onCancel={() => setConfirmStop(false)}
        onConfirm={() => {
          setConfirmStop(false)
          void window.api.queue.emergencyStop().then((next) => useAppStore.getState().applySnapshot(next))
        }}
      />
    </div>
  )
}

function Kpi({ label, value, badge }: { label: string; value: string; badge?: boolean }): JSX.Element {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
      <div className="text-xs uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-2 text-lg font-semibold text-white">{badge ? <StatusBadge value={value} /> : value}</div>
    </div>
  )
}

function emptySlot(slot: 0 | 1) {
  return {
    slot,
    taskId: null,
    profileId: null,
    label: null,
    status: null,
    startedAt: null,
    plannedDurationSec: null
  }
}

function labelBarrier(kind: string | null): string {
  if (kind === 'pair-cooldown') return 'Охлаждение между парами'
  if (kind === 'second-slot-delay') return 'Задержка второго слота'
  if (kind === 'pair-close') return 'Ожидание закрытия пары'
  return 'Барьер'
}
