import { BrowserWindow, ipcMain } from 'electron'
import { IPC_CHANNELS } from '../../shared/constants'
import {
  appSettingsSchema,
  batchIdSchema,
  createBatchSchema,
  logExportSchema,
  logFilterSchema,
  manualActionSchema,
  profileCheckProxySchema,
  profileImportSchema,
  profileMetadataSyncSchema,
  profileRemoveSchema,
  profileUpsertSchema,
  screenshotImportConfirmSchema,
  settingsPatchSchema
} from '../../shared/schemas'
import type {
  AppSettings,
  LogEntry,
  LogFilter,
  ProfileMetadataSyncResult,
  QueueSnapshot
} from '../../shared/types'
import { AllowlistGuard } from '../api/allowlistGuard'
import { BrowserClient } from '../api/browserClient'
import { parseProfileImport } from '../importProfiles'
import { confirmScreenshotImport } from '../screenshotImport'
import { ProxyChecker } from '../proxy/checker'
import { createLiveBrowserClient, QueueScheduler } from '../queue/scheduler'
import { TaskRunner } from '../runner/taskRunner'
import { AllowlistRepo } from '../storage/allowlistRepo'
import type { SqliteDatabase } from '../storage/db'
import { LogsRepo } from '../storage/logsRepo'
import { QueueRepo } from '../storage/queueRepo'
import { SettingsRepo } from '../storage/settingsRepo'

export interface AppRuntime {
  db: SqliteDatabase
  allowlist: AllowlistRepo
  queue: QueueRepo
  logs: LogsRepo
  settings: SettingsRepo
  guard: AllowlistGuard
  scheduler: QueueScheduler
  checker: ProxyChecker
}

function csvEscape(value: string): string {
  if (/[",\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}

function logsToCsv(entries: LogEntry[]): string {
  const header = ['id', 'timestamp', 'level', 'profile_id', 'batch_id', 'category', 'message', 'meta_json']
  const rows = entries.map((entry) =>
    [
      String(entry.id),
      entry.timestamp,
      entry.level,
      entry.profileId ?? '',
      entry.batchId ?? '',
      entry.category,
      entry.message,
      entry.metaJson ?? ''
    ]
      .map(csvEscape)
      .join(',')
  )
  return [header.join(','), ...rows].join('\n')
}

function broadcast(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(channel, payload)
  }
}

export function createRuntime(db: SqliteDatabase, screenshotsDir?: string): AppRuntime {
  const allowlist = new AllowlistRepo(db)
  const queue = new QueueRepo(db)
  const logs = new LogsRepo(db)
  const settings = new SettingsRepo(db)
  const guard = new AllowlistGuard(allowlist, logs)
  const checker = new ProxyChecker()
  const runner = new TaskRunner({ guard, allowlist, queue, logs, checker, screenshotsDir })
  const scheduler = new QueueScheduler({
    allowlist,
    queue,
    logs,
    settings,
    guard,
    runner,
    createLiveClient: () => createLiveBrowserClient(guard, settings),
    onChange: (snapshot: QueueSnapshot) => {
      broadcast(IPC_CHANNELS.eventSnapshot, snapshot)
      broadcast(IPC_CHANNELS.eventQueue, snapshot)
    }
  })

  logs.onInsert = (entry) => {
    broadcast(IPC_CHANNELS.eventLog, entry)
  }

  return { db, allowlist, queue, logs, settings, guard, scheduler, checker }
}

function wrap<T>(fn: () => Promise<T> | T): Promise<T> {
  return Promise.resolve()
    .then(fn)
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : 'Внутренняя ошибка'
      throw new Error(message)
    })
}

export function registerIpcHandlers(runtime: AppRuntime): void {
  ipcMain.handle(IPC_CHANNELS.profilesList, () => wrap(() => runtime.allowlist.list()))

  ipcMain.handle(IPC_CHANNELS.profilesAdd, (_event, payload: unknown) =>
    wrap(() => {
      const input = profileUpsertSchema.parse(payload)
      const saved = runtime.allowlist.upsert(input)
      runtime.logs.insert({
        level: 'INFO',
        profileId: saved.id,
        category: 'allowlist',
        message: `Профиль ${saved.id} добавлен в белый список`
      })
      return saved
    })
  )

  ipcMain.handle(IPC_CHANNELS.profilesUpdate, (_event, payload: unknown) =>
    wrap(() => {
      const input = profileUpsertSchema.parse(payload)
      runtime.guard.allowlistGuard(input.id)
      const saved = runtime.allowlist.upsert(input)
      runtime.logs.insert({
        level: 'INFO',
        profileId: input.id,
        category: 'allowlist',
        message: `Профиль ${input.id} обновлён в белом списке`
      })
      return saved
    })
  )

  ipcMain.handle(IPC_CHANNELS.profilesRemove, (_event, payload: unknown) =>
    wrap(() => {
      const { id } = profileRemoveSchema.parse(payload)
      runtime.guard.allowlistGuard(id)
      if (runtime.scheduler.isRunning()) {
        throw new Error('Нельзя удалять профили во время выполнения очереди')
      }
      runtime.allowlist.remove(id)
      runtime.logs.insert({
        level: 'INFO',
        profileId: id,
        category: 'allowlist',
        message: `Профиль ${id} удалён из белого списка`
      })
    })
  )

  ipcMain.handle(IPC_CHANNELS.profilesImport, (_event, payload: unknown) =>
    wrap(() => {
      const { text } = profileImportSchema.parse(payload)
      const rows = parseProfileImport(text)
      if (rows.length === 0) {
        throw new Error('Не найдено ни одного profile_id для импорта')
      }
      const saved = rows.map((row) => runtime.allowlist.upsert(row))
      runtime.logs.insert({
        level: 'INFO',
        category: 'allowlist',
        message: `Импортировано профилей: ${saved.length}`,
        meta: { ids: saved.map((row) => row.id) }
      })
      return saved
    })
  )

  ipcMain.handle(IPC_CHANNELS.profilesConfirmScreenshot, (_event, payload: unknown) =>
    wrap(() => {
      const { items } = screenshotImportConfirmSchema.parse(payload)
      return confirmScreenshotImport(runtime.allowlist, runtime.logs, items)
    })
  )

  ipcMain.handle(IPC_CHANNELS.profilesSyncMetadata, (_event, payload: unknown) =>
    wrap(async () => {
      const { ids } = profileMetadataSyncSchema.parse(payload)
      const client = new BrowserClient(runtime.guard, () => runtime.settings.get())
      const results: ProfileMetadataSyncResult[] = []
      for (const id of ids) {
        runtime.guard.allowlistGuard(id)
        try {
          const meta = await client.queryProfileMetadata(id)
          const current = runtime.allowlist.get(id)
          if (!current) {
            throw new Error(`Профиль ${id} отсутствует в белом списке`)
          }
          runtime.allowlist.upsert({
            id,
            label: meta.name || current.label,
            proxyHost: meta.proxyHost ?? current.proxyHost,
            proxyPort: meta.proxyPort ?? current.proxyPort,
            proxyType: meta.proxyType ?? current.proxyType,
            proxyUser: meta.proxyUser ?? current.proxyUser,
            proxyPass: meta.proxyPass ?? current.proxyPass,
            enabledForQueue: current.enabledForQueue
          })
          if (meta.status) {
            runtime.allowlist.updateRunStatus(id, meta.status)
          }
          if (meta.ip) {
            runtime.allowlist.updateProxyResult(id, current.proxyStatus, meta.ip)
          }
          results.push({
            profileId: id,
            ok: true,
            name: meta.name,
            status: meta.status,
            proxyHost: meta.proxyHost,
            error: null
          })
        } catch (error) {
          results.push({
            profileId: id,
            ok: false,
            name: null,
            status: null,
            proxyHost: null,
            error: error instanceof Error ? error.message : 'Синхронизация не удалась'
          })
        }
      }
      runtime.logs.insert({
        level: 'INFO',
        category: 'allowlist',
        message: `Синхронизированы метаданные для ${results.filter((item) => item.ok).length} подтверждённых профилей`,
        meta: { ids }
      })
      return results
    })
  )

  ipcMain.handle(IPC_CHANNELS.profilesCheckProxy, (_event, payload: unknown) =>
    wrap(async () => {
      const { id } = profileCheckProxySchema.parse(payload)
      runtime.guard.allowlistGuard(id)
      const profile = runtime.allowlist.get(id)
      if (!profile) {
        throw new Error(`Профиль ${id} не найден`)
      }
      const settings = runtime.settings.get()
      if (settings.dryRunMode) {
        const result = {
          profileId: id,
          ok: true,
          ip: profile.lastIp ?? '127.0.0.1',
          latencyMs: 1,
          error: null
        }
        runtime.allowlist.updateProxyResult(id, 'ok', result.ip)
        runtime.logs.insert({
          level: 'INFO',
          profileId: id,
          category: 'proxy',
          message: 'Dry-Run: проверка прокси симулирована'
        })
        return result
      }
      const result = await runtime.checker.check(profile)
      runtime.allowlist.updateProxyResult(id, result.ok ? 'ok' : 'fail', result.ip)
      runtime.logs.insert({
        level: result.ok ? 'INFO' : 'WARN',
        profileId: id,
        category: 'proxy',
        message: result.ok ? `Прокси OK, IP ${result.ip}` : result.error || 'Прокси недоступен'
      })
      return result
    })
  )

  ipcMain.handle(IPC_CHANNELS.batchesList, () => wrap(() => runtime.queue.listBatches()))

  ipcMain.handle(IPC_CHANNELS.batchesCreate, (_event, payload: unknown) =>
    wrap(() => {
      const input = createBatchSchema.parse(payload)
      for (const profileId of input.profileIds) {
        runtime.guard.allowlistGuard(profileId)
        const profile = runtime.allowlist.get(profileId)
        if (!profile?.enabledForQueue) {
          throw new Error(`Профиль ${profileId} выключен для очереди`)
        }
      }
      const created = runtime.queue.createBatch(input.name, input.profileIds)
      runtime.logs.insert({
        level: 'INFO',
        batchId: created.batch.id,
        category: 'queue',
        message: `Создана партия «${created.batch.name}» на ${created.batch.totalCount} профилей`
      })
      return created
    })
  )

  ipcMain.handle(IPC_CHANNELS.batchesGet, (_event, payload: unknown) =>
    wrap(() => {
      const { batchId } = batchIdSchema.parse(payload)
      const batch = runtime.queue.getBatch(batchId)
      if (!batch) {
        return null
      }
      return { batch, tasks: runtime.queue.listTasks(batchId) }
    })
  )

  ipcMain.handle(IPC_CHANNELS.queueSnapshot, () => wrap(() => runtime.scheduler.getSnapshot()))

  ipcMain.handle(IPC_CHANNELS.queueStart, (_event, payload: unknown) =>
    wrap(async () => {
      const { batchId } = batchIdSchema.parse(payload)
      await runtime.scheduler.start(batchId)
      return runtime.scheduler.getSnapshot()
    })
  )

  ipcMain.handle(IPC_CHANNELS.queuePause, () =>
    wrap(() => {
      runtime.scheduler.pause()
      return runtime.scheduler.getSnapshot()
    })
  )

  ipcMain.handle(IPC_CHANNELS.queueResume, () =>
    wrap(() => {
      runtime.scheduler.resume()
      return runtime.scheduler.getSnapshot()
    })
  )

  ipcMain.handle(IPC_CHANNELS.queueEmergencyStop, () =>
    wrap(async () => {
      await runtime.scheduler.emergencyStop()
      return runtime.scheduler.getSnapshot()
    })
  )

  ipcMain.handle(IPC_CHANNELS.queueManualAction, (_event, payload: unknown) =>
    wrap(() => {
      const { taskId, action } = manualActionSchema.parse(payload)
      runtime.scheduler.resolveManual(taskId, action)
      runtime.logs.insert({
        level: 'INFO',
        category: 'scenario',
        message: `Оператор выбрал «${action}» для задачи ${taskId}`
      })
      return runtime.scheduler.getSnapshot()
    })
  )

  ipcMain.handle(IPC_CHANNELS.logsList, (_event, payload: unknown) =>
    wrap(() => {
      const filter = payload === undefined ? {} : logFilterSchema.parse(payload)
      return runtime.logs.list(filter as LogFilter)
    })
  )

  ipcMain.handle(IPC_CHANNELS.logsExport, (_event, payload: unknown) =>
    wrap(() => {
      const { format, filter } = logExportSchema.parse(payload)
      const entries = runtime.logs.list({ ...(filter ?? {}), limit: filter?.limit ?? 5000 })
      return format === 'csv' ? logsToCsv(entries) : JSON.stringify(entries, null, 2)
    })
  )

  ipcMain.handle(IPC_CHANNELS.settingsGet, () => wrap(() => runtime.settings.get()))

  ipcMain.handle(IPC_CHANNELS.settingsSet, (_event, payload: unknown) =>
    wrap(() => {
      const current = runtime.settings.get()
      const patch = settingsPatchSchema.parse(payload)
      const next: AppSettings = appSettingsSchema.parse({
        ...current,
        ...patch,
        timings: {
          ...current.timings,
          ...(patch.timings ?? {}),
          maxConcurrency: 2
        },
        scenario: patch.scenario ?? current.scenario
      })
      if (runtime.scheduler.isRunning()) {
        throw new Error('Нельзя менять настройки во время выполнения очереди')
      }
      const saved = runtime.settings.set(next)
      runtime.logs.insert({
        level: 'INFO',
        category: 'settings',
        message: saved.dryRunMode ? 'Настройки сохранены, Dry-Run Mode включён' : 'Настройки сохранены, Dry-Run Mode выключен'
      })
      return saved
    })
  )

  ipcMain.handle(IPC_CHANNELS.apiPing, () =>
    wrap(async () => {
      const settings = runtime.settings.get()
      if (settings.dryRunMode) {
        return { ok: true, message: 'Dry-Run: ping Local API не выполняется' }
      }
      const client = new BrowserClient(runtime.guard, () => runtime.settings.get())
      return client.ping()
    })
  )

  ipcMain.handle(IPC_CHANNELS.apiAvailability, () =>
    wrap(async () => {
      const client = new BrowserClient(runtime.guard, () => runtime.settings.get())
      return client.probe()
    })
  )
}

export function unregisterIpcHandlers(): void {
  for (const channel of Object.values(IPC_CHANNELS)) {
    if (!channel.startsWith('event:')) {
      ipcMain.removeHandler(channel)
    }
  }
}
