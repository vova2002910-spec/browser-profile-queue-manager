import { Monitor } from 'lucide-react'
import type { SlotState } from '../../../shared/types'
import { StatusBadge } from './StatusBadge'

interface SlotCardProps {
  slot: SlotState
}

export function SlotCard({ slot }: SlotCardProps): JSX.Element {
  const busy = Boolean(slot.profileId)
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 shadow-lg shadow-black/20">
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
        </div>
      ) : (
        <div className="text-sm text-slate-500">Слот свободен. Одновременно открыто не больше двух окон.</div>
      )}
    </div>
  )
}
