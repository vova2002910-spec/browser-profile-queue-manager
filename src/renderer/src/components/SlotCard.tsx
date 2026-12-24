import { Monitor } from 'lucide-react'
import type { ManualAction, SlotState } from '../../../shared/types'
import { StatusBadge } from './StatusBadge'

interface SlotCardProps {
  slot: SlotState
  onManualAction?: (taskId: string, action: ManualAction) => void
}

export function SlotCard({ slot, onManualAction }: SlotCardProps): JSX.Element {
  const busy = Boolean(slot.profileId)
  const waiting = slot.status === 'WAITING_MANUAL'
  return (
    <div
      className={`rounded-2xl border p-5 shadow-lg shadow-black/20 ${
        waiting
          ? 'border-amber-400 bg-amber-500/10 ring-2 ring-amber-400/70'
          : 'border-slate-800 bg-slate-900/80'
      }`}
    >
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm text-slate-400">
          <Monitor className="h-4 w-4" />
          Слот {slot.slot + 1}
        </div>
        {slot.status ? <StatusBadge value={slot.status} /> : <StatusBadge value="IDLE" />}
      </div>
      {busy ? (
        <div className="space-y-2">
          <div className="text-lg font-semibold text-white">{slot.label}</div>
          <div className="font-mono text-sm text-slate-400">{slot.profileId}</div>
          <div className="text-xs text-slate-500">
            План: {slot.plannedDurationSec ?? '—'} с
            {slot.startedAt ? ` · старт ${new Date(slot.startedAt).toLocaleTimeString('ru-RU')}` : ''}
          </div>
          {waiting && slot.taskId ? (
            <div className="space-y-3 pt-2">
              <div className="text-sm text-amber-100">Слот ждёт ручного подтверждения.</div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm text-white hover:bg-emerald-500"
                  onClick={() => onManualAction?.(slot.taskId as string, 'continue')}
                >
                  Продолжить
                </button>
                <button
                  type="button"
                  className="rounded-lg bg-slate-700 px-3 py-1.5 text-sm text-white hover:bg-slate-600"
                  onClick={() => onManualAction?.(slot.taskId as string, 'skip')}
                >
                  Пропустить
                </button>
                <button
                  type="button"
                  className="rounded-lg bg-rose-700 px-3 py-1.5 text-sm text-white hover:bg-rose-600"
                  onClick={() => onManualAction?.(slot.taskId as string, 'close')}
                >
                  Закрыть профиль
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="text-sm text-slate-500">Слот свободен. Одновременно открыто не больше двух окон.</div>
      )}
    </div>
  )
}
