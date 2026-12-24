import { create } from 'zustand'
import type {
  AllowedProfile,
  AppSettings,
  Batch,
  LogEntry,
  LogFilter,
  QueueSnapshot
} from '../../../shared/types'

export type PageId = 'dashboard' | 'profiles' | 'converter' | 'scenario' | 'queue' | 'logs' | 'settings'

interface AppState {
  page: PageId
  profiles: AllowedProfile[]
  batches: Batch[]
  logs: LogEntry[]
  settings: AppSettings | null
  snapshot: QueueSnapshot | null
  error: string | null
  loading: boolean
  setPage: (page: PageId) => void
  setError: (error: string | null) => void
  bootstrap: () => Promise<void>
  refreshProfiles: () => Promise<void>
  refreshBatches: () => Promise<void>
  refreshLogs: (filter?: LogFilter) => Promise<void>
  refreshSettings: () => Promise<void>
  applySnapshot: (snapshot: QueueSnapshot) => void
  prependLog: (entry: LogEntry) => void
}

const emptySnapshot: QueueSnapshot = {
  batch: null,
  tasks: [],
  slots: [
    {
      slot: 0,
      taskId: null,
      profileId: null,
      label: null,
      status: null,
      startedAt: null,
      plannedDurationSec: null
    },
    {
      slot: 1,
      taskId: null,
      profileId: null,
      label: null,
      status: null,
      startedAt: null,
      plannedDurationSec: null
    }
  ],
  barrier: { active: false, pairIndex: null, remainingMs: 0, kind: null },
  paused: false,
  emergency: false,
  dryRunMode: true,
  etaSec: null,
  activeCount: 0
}

export const useAppStore = create<AppState>((set, get) => ({
  page: 'dashboard',
  profiles: [],
  batches: [],
  logs: [],
  settings: null,
  snapshot: emptySnapshot,
  error: null,
  loading: false,
  setPage: (page) => set({ page }),
  setError: (error) => set({ error }),
  applySnapshot: (snapshot) => set({ snapshot }),
  prependLog: (entry) => set({ logs: [entry, ...get().logs].slice(0, 1000) }),
  bootstrap: async () => {
    set({ loading: true, error: null })
    try {
      const [profiles, batches, logs, settings, snapshot] = await Promise.all([
        window.api.profiles.list(),
        window.api.batches.list(),
        window.api.logs.list({ limit: 300 }),
        window.api.settings.get(),
        window.api.queue.snapshot()
      ])
      set({ profiles, batches, logs, settings, snapshot, loading: false })
    } catch (error) {
      set({
        loading: false,
        error: error instanceof Error ? error.message : 'Не удалось загрузить данные'
      })
    }
  },
  refreshProfiles: async () => {
    set({ profiles: await window.api.profiles.list() })
  },
  refreshBatches: async () => {
    set({ batches: await window.api.batches.list() })
  },
  refreshLogs: async (filter) => {
    set({ logs: await window.api.logs.list(filter ?? { limit: 300 }) })
  },
  refreshSettings: async () => {
    set({ settings: await window.api.settings.get() })
  }
}))

export function bindLiveEvents(): () => void {
  const offSnapshot = window.api.onSnapshot((snapshot) => {
    useAppStore.getState().applySnapshot(snapshot)
    void useAppStore.getState().refreshBatches()
  })
  const offLog = window.api.onLog((entry) => {
    useAppStore.getState().prependLog(entry)
  })
  return () => {
    offSnapshot()
    offLog()
  }
}
