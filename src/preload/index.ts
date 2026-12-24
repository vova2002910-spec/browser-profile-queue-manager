import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC_CHANNELS } from '../shared/constants'
import type {
  AllowedProfile,
  ApiPingResult,
  AppSettings,
  Batch,
  CreateBatchInput,
  LogEntry,
  LogFilter,
  ProfileMetadataSyncResult,
  ProfileUpsertInput,
  ProxyCheckResult,
  ManualAction,
  QueueSnapshot,
  ScreenshotImportItem,
  Task
} from '../shared/types'

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: T): void => {
    listener(payload)
  }
  ipcRenderer.on(channel, wrapped)
  return () => {
    ipcRenderer.removeListener(channel, wrapped)
  }
}

const api = {
  profiles: {
    list: (): Promise<AllowedProfile[]> => ipcRenderer.invoke(IPC_CHANNELS.profilesList),
    add: (input: ProfileUpsertInput): Promise<AllowedProfile> =>
      ipcRenderer.invoke(IPC_CHANNELS.profilesAdd, input),
    update: (input: ProfileUpsertInput): Promise<AllowedProfile> =>
      ipcRenderer.invoke(IPC_CHANNELS.profilesUpdate, input),
    remove: (id: string): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.profilesRemove, { id }),
    importText: (text: string): Promise<AllowedProfile[]> =>
      ipcRenderer.invoke(IPC_CHANNELS.profilesImport, { text }),
    confirmScreenshot: (items: ScreenshotImportItem[]): Promise<AllowedProfile[]> =>
      ipcRenderer.invoke(IPC_CHANNELS.profilesConfirmScreenshot, { items }),
    syncMetadata: (ids: string[]): Promise<ProfileMetadataSyncResult[]> =>
      ipcRenderer.invoke(IPC_CHANNELS.profilesSyncMetadata, { ids }),
    checkProxy: (id: string): Promise<ProxyCheckResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.profilesCheckProxy, { id })
  },
  batches: {
    list: (): Promise<Batch[]> => ipcRenderer.invoke(IPC_CHANNELS.batchesList),
    create: (input: CreateBatchInput): Promise<{ batch: Batch; tasks: Task[] }> =>
      ipcRenderer.invoke(IPC_CHANNELS.batchesCreate, input),
    get: (batchId: string): Promise<{ batch: Batch; tasks: Task[] } | null> =>
      ipcRenderer.invoke(IPC_CHANNELS.batchesGet, { batchId })
  },
  queue: {
    snapshot: (): Promise<QueueSnapshot> => ipcRenderer.invoke(IPC_CHANNELS.queueSnapshot),
    start: (batchId: string): Promise<QueueSnapshot> =>
      ipcRenderer.invoke(IPC_CHANNELS.queueStart, { batchId }),
    pause: (): Promise<QueueSnapshot> => ipcRenderer.invoke(IPC_CHANNELS.queuePause),
    resume: (): Promise<QueueSnapshot> => ipcRenderer.invoke(IPC_CHANNELS.queueResume),
    emergencyStop: (): Promise<QueueSnapshot> => ipcRenderer.invoke(IPC_CHANNELS.queueEmergencyStop),
    manualAction: (taskId: string, action: ManualAction): Promise<QueueSnapshot> =>
      ipcRenderer.invoke(IPC_CHANNELS.queueManualAction, { taskId, action })
  },
  logs: {
    list: (filter?: LogFilter): Promise<LogEntry[]> => ipcRenderer.invoke(IPC_CHANNELS.logsList, filter),
    export: (format: 'json' | 'csv', filter?: LogFilter): Promise<string> =>
      ipcRenderer.invoke(IPC_CHANNELS.logsExport, { format, filter })
  },
  settings: {
    get: (): Promise<AppSettings> => ipcRenderer.invoke(IPC_CHANNELS.settingsGet),
    set: (settings: Partial<AppSettings>): Promise<AppSettings> =>
      ipcRenderer.invoke(IPC_CHANNELS.settingsSet, settings)
  },
  api: {
    ping: (): Promise<ApiPingResult> => ipcRenderer.invoke(IPC_CHANNELS.apiPing),
    availability: (): Promise<ApiPingResult> => ipcRenderer.invoke(IPC_CHANNELS.apiAvailability)
  },
  onSnapshot: (listener: (snapshot: QueueSnapshot) => void): (() => void) =>
    subscribe(IPC_CHANNELS.eventSnapshot, listener),
  onLog: (listener: (entry: LogEntry) => void): (() => void) => subscribe(IPC_CHANNELS.eventLog, listener)
}

contextBridge.exposeInMainWorld('api', api)

export type DesktopApi = typeof api
