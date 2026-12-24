import type { BatchStatus, LogLevel, ProxyStatus, TaskStatus } from '../../../shared/types'

const TONES: Record<string, string> = {
  DRAFT: 'bg-slate-700 text-slate-200',
  RUNNING: 'bg-emerald-500/20 text-emerald-300',
  PAUSED: 'bg-amber-500/20 text-amber-300',
  COMPLETED: 'bg-sky-500/20 text-sky-300',
  STOPPED: 'bg-orange-500/20 text-orange-300',
  FAILED: 'bg-rose-500/20 text-rose-300',
  PENDING: 'bg-slate-700 text-slate-300',
  CHECKING_PROXY: 'bg-cyan-500/20 text-cyan-300',
  STARTING: 'bg-indigo-500/20 text-indigo-300',
  WAITING_MANUAL: 'bg-amber-400/25 text-amber-200',
  WAITING_COOLDOWN: 'bg-violet-500/20 text-violet-300',
  CHECKPOINT: 'bg-rose-500/20 text-rose-300',
  AUTH_REQUIRED: 'bg-orange-500/20 text-orange-300',
  STOPPING: 'bg-orange-500/20 text-orange-300',
  CLOSED: 'bg-emerald-500/20 text-emerald-300',
  SKIPPED: 'bg-slate-600 text-slate-200',
  ERROR: 'bg-rose-500/20 text-rose-300',
  INFO: 'bg-sky-500/20 text-sky-300',
  WARN: 'bg-amber-500/20 text-amber-300',
  GUARD_BLOCK: 'bg-fuchsia-500/20 text-fuchsia-300',
  BLOCKED_BY_ALLOWLIST: 'bg-fuchsia-500/20 text-fuchsia-300',
  ok: 'bg-emerald-500/20 text-emerald-300',
  fail: 'bg-rose-500/20 text-rose-300',
  unknown: 'bg-slate-700 text-slate-300'
}

interface StatusBadgeProps {
  value: BatchStatus | TaskStatus | LogLevel | ProxyStatus | string
}

export function StatusBadge({ value }: StatusBadgeProps): JSX.Element {
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${TONES[value] ?? 'bg-slate-700 text-slate-200'}`}>
      {value}
    </span>
  )
}
