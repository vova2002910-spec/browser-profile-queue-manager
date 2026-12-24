import { MAX_CONCURRENCY } from '../../shared/constants'
import type {
  AppSettings,
  BarrierState,
  ManualAction,
  QueueSnapshot,
  SlotState,
  Task,
  TaskStatus
} from '../../shared/types'
import { ACTIVE_TASK_STATUSES } from '../../shared/types'
import type { BrowserApi } from '../api/browserClient'
import { DryRunBrowserClient, BrowserClient } from '../api/browserClient'
import type { AllowlistGuard } from '../api/allowlistGuard'
import type { TaskRunner } from '../runner/taskRunner'
import type { AllowlistRepo } from '../storage/allowlistRepo'
import type { LogsRepo } from '../storage/logsRepo'
import type { QueueRepo } from '../storage/queueRepo'
import type { SettingsRepo } from '../storage/settingsRepo'
import { isAbortError, randomInt, sleep } from './timing'

export interface SchedulerDeps {
  allowlist: AllowlistRepo
  queue: QueueRepo
  logs: LogsRepo
  settings: SettingsRepo
  guard: AllowlistGuard
  runner: TaskRunner
  createLiveClient: () => BrowserApi
  createDryRunClient?: () => BrowserApi
  onChange?: (snapshot: QueueSnapshot) => void
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>
}

const EMPTY_SLOT = (slot: 0 | 1): SlotState => ({
  slot,
  taskId: null,
  profileId: null,
  label: null,
  status: null,
  startedAt: null,
  plannedDurationSec: null
})

export class QueueScheduler {
  private batchId: string | null = null
  private paused = false
  private emergency = false
  private abort: AbortController | null = null
  private running = false
  private slots: [SlotState, SlotState] = [EMPTY_SLOT(0), EMPTY_SLOT(1)]
  private barrier: BarrierState = { active: false, pairIndex: null, remainingMs: 0, kind: null }
  private dryRunMode = true
  private browser: BrowserApi | null = null
  private readonly activeProfiles = new Set<string>()
  private loopPromise: Promise<void> | null = null
  private pauseWaiters: Array<() => void> = []
  private readonly manualWaiters = new Map<string, (action: ManualAction) => void>()

  constructor(private readonly deps: SchedulerDeps) {}

  getSnapshot(): QueueSnapshot {
    const batch = this.batchId ? this.deps.queue.getBatch(this.batchId) : this.deps.queue.getActiveBatch()
    const tasks = batch ? this.deps.queue.listTasks(batch.id) : []
    return {
      batch,
      tasks,
      slots: this.slots,
      barrier: this.barrier,
      paused: this.paused,
      emergency: this.emergency,
      dryRunMode: this.dryRunMode,
      etaSec: this.estimateEta(tasks),
      activeCount: this.activeProfiles.size
    }
  }

  isRunning(): boolean {
    return this.running
  }

  async start(batchId: string): Promise<void> {
    if (this.running) {
      throw new Error('Очередь уже выполняется')
    }

    const batch = this.deps.queue.getBatch(batchId)
    if (!batch) {
      throw new Error(`Партия ${batchId} не найдена`)
    }
    if (batch.status === 'RUNNING' || batch.status === 'PAUSED') {
      throw new Error('Эта партия уже запущена')
    }

    const tasks = this.deps.queue.listTasks(batchId)
    if (tasks.length === 0) {
      throw new Error('В партии нет задач')
    }

    for (const task of tasks) {
      this.deps.guard.allowlistGuard(task.profileId, batchId)
      const profile = this.deps.allowlist.get(task.profileId)
      if (!profile?.enabledForQueue) {
        throw new Error(`Профиль ${task.profileId} выключен для очереди`)
      }
    }

    const settings = this.deps.settings.get()
    this.batchId = batchId
    this.paused = false
    this.emergency = false
    this.abort = new AbortController()
    this.running = true
    this.dryRunMode = settings.dryRunMode
    this.activeProfiles.clear()
    this.slots = [EMPTY_SLOT(0), EMPTY_SLOT(1)]
    this.browser = settings.dryRunMode
      ? (this.deps.createDryRunClient?.() ?? new DryRunBrowserClient(this.deps.guard))
      : this.deps.createLiveClient()

    this.deps.queue.updateBatch(batchId, {
      status: 'RUNNING',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      completedCount: 0,
      failedCount: 0
    })
    this.deps.logs.insert({
      level: 'INFO',
      batchId,
      category: 'scheduler',
      message: settings.dryRunMode
        ? 'Запуск очереди в Dry-Run Mode'
        : 'Запуск очереди с обращением к Local API',
      meta: { total: tasks.length, maxConcurrency: MAX_CONCURRENCY }
    })
    this.emit()

    this.loopPromise = this.runLoop(batchId, settings).finally(() => {
      this.running = false
      this.paused = false
      this.browser = null
      this.activeProfiles.clear()
      this.slots = [EMPTY_SLOT(0), EMPTY_SLOT(1)]
      this.barrier = { active: false, pairIndex: null, remainingMs: 0, kind: null }
      this.emit()
    })
  }

  pause(): void {
    if (!this.running || this.paused) {
      return
    }
    this.paused = true
    if (this.batchId) {
      this.deps.queue.updateBatch(this.batchId, { status: 'PAUSED' })
      this.deps.logs.insert({
        level: 'INFO',
        batchId: this.batchId,
        category: 'scheduler',
        message: 'Очередь поставлена на паузу'
      })
    }
    this.emit()
  }

  resume(): void {
    if (!this.running || !this.paused) {
      return
    }
    this.paused = false
    if (this.batchId) {
      this.deps.queue.updateBatch(this.batchId, { status: 'RUNNING' })
      this.deps.logs.insert({
        level: 'INFO',
        batchId: this.batchId,
        category: 'scheduler',
        message: 'Очередь возобновлена'
      })
    }
    const waiters = this.pauseWaiters.splice(0)
    for (const waiter of waiters) {
      waiter()
    }
    this.emit()
  }

  resolveManual(taskId: string, action: ManualAction): void {
    const waiter = this.manualWaiters.get(taskId)
    if (!waiter) {
      throw new Error('Этот слот сейчас не ждёт ручного подтверждения')
    }
    this.manualWaiters.delete(taskId)
    waiter(action)
  }

  async emergencyStop(): Promise<void> {
    if (!this.running) {
      return
    }
    this.emergency = true
    this.paused = false
    this.abort?.abort()
    const waiters = this.pauseWaiters.splice(0)
    for (const waiter of waiters) {
      waiter()
    }
    const manuals = [...this.manualWaiters.entries()]
    this.manualWaiters.clear()
    for (const [, resolve] of manuals) {
      resolve('close')
    }

    const batchId = this.batchId
    const browser = this.browser
    const active = [...this.activeProfiles]
    this.deps.logs.insert({
      level: 'WARN',
      batchId,
      category: 'scheduler',
      message: 'Emergency Stop: закрываются только активные профили текущего запуска',
      meta: { activeProfiles: active }
    })

    if (browser && batchId) {
      for (const profileId of active) {
        try {
          await this.deps.runner.emergencyClose(profileId, batchId, browser, this.dryRunMode)
        } catch (error) {
          this.deps.logs.insert({
            level: 'ERROR',
            profileId,
            batchId,
            category: 'scheduler',
            message: error instanceof Error ? error.message : 'Не удалось аварийно закрыть профиль'
          })
        }
      }
    }

    if (this.loopPromise) {
      await this.loopPromise
    }
  }

  async waitForIdle(): Promise<void> {
    if (this.loopPromise) {
      await this.loopPromise
    }
  }

  private async runLoop(batchId: string, settings: AppSettings): Promise<void> {
    const browser = this.browser
    if (!browser) {
      throw new Error('Browser client не инициализирован')
    }

    try {
      const tasks = this.deps.queue.listTasks(batchId)
      const pairIndexes = [...new Set(tasks.map((task) => task.pairIndex))].sort((a, b) => a - b)

      for (const pairIndex of pairIndexes) {
        await this.waitIfPaused()
        if (this.emergency) {
          break
        }

        const pairTasks = this.deps.queue
          .listTasks(batchId)
          .filter((task) => task.pairIndex === pairIndex && task.status === 'PENDING')
        if (pairTasks.length === 0) {
          continue
        }
        if (pairTasks.length > MAX_CONCURRENCY) {
          throw new Error('Пара содержит больше задач, чем разрешённый лимит слотов')
        }

        this.deps.logs.insert({
          level: 'INFO',
          batchId,
          category: 'scheduler',
          message: `Старт пары ${pairIndex + 1}: ${pairTasks.map((task) => task.profileId).join(', ')}`
        })

        const runners: Promise<Task>[] = []
        runners.push(this.launchTask(pairTasks[0], 0, settings, browser))

        if (pairTasks[1]) {
          const delaySec = randomInt(
            settings.timings.secondSlotStartDelaySec.min,
            settings.timings.secondSlotStartDelaySec.max
          )
          await this.waitWithBarrier(pairIndex, 'second-slot-delay', delaySec * 1000)
          await this.waitIfPaused()
          if (!this.emergency) {
            runners.push(this.launchTask(pairTasks[1], 1, settings, browser))
          }
        }

        await Promise.all(runners)
        await this.waitUntilPairClosed(batchId, pairIndex)

        if (this.emergency) {
          break
        }

        const hasNext = pairIndexes.some((index) => index > pairIndex)
        if (hasNext) {
          const cooldownSec = randomInt(
            settings.timings.cooldownBetweenPairsSec.min,
            settings.timings.cooldownBetweenPairsSec.max
          )
          this.deps.logs.insert({
            level: 'INFO',
            batchId,
            category: 'scheduler',
            message: `Оба профиля пары ${pairIndex + 1} закрыты, охлаждение ${cooldownSec} с`
          })
          await this.waitWithBarrier(pairIndex, 'pair-cooldown', cooldownSec * 1000)
        }
      }

      const finishedAt = new Date().toISOString()
      if (this.emergency) {
        this.deps.queue.markPendingSkipped(batchId, finishedAt)
        this.deps.queue.recountBatch(batchId)
        this.deps.queue.updateBatch(batchId, { status: 'STOPPED', finishedAt })
        this.deps.logs.insert({
          level: 'WARN',
          batchId,
          category: 'scheduler',
          message: 'Партия остановлена аварийно'
        })
      } else {
        const recounted = this.deps.queue.recountBatch(batchId)
        const status = recounted.failedCount > 0 && recounted.completedCount === 0 ? 'FAILED' : 'COMPLETED'
        this.deps.queue.updateBatch(batchId, { status, finishedAt })
        this.deps.logs.insert({
          level: recounted.failedCount > 0 ? 'WARN' : 'INFO',
          batchId,
          category: 'scheduler',
          message: `Партия завершена: успешно ${recounted.completedCount}, ошибок ${recounted.failedCount}`
        })
      }
    } catch (error) {
      const finishedAt = new Date().toISOString()
      this.deps.queue.updateBatch(batchId, { status: 'FAILED', finishedAt })
      this.deps.logs.insert({
        level: 'ERROR',
        batchId,
        category: 'scheduler',
        message: error instanceof Error ? error.message : 'Планировщик завершился с ошибкой'
      })
    }
  }

  private async launchTask(
    task: Task,
    slot: 0 | 1,
    settings: AppSettings,
    browser: BrowserApi
  ): Promise<Task> {
    if (this.activeProfiles.size >= MAX_CONCURRENCY) {
      throw new Error('Превышен лимит одновременных окон')
    }
    this.deps.guard.allowlistGuard(task.profileId, task.batchId)
    this.activeProfiles.add(task.profileId)
    this.assignSlot(slot, task)
    this.emit()

    try {
      const result = await this.deps.runner.run({
        task,
        settings,
        browser,
        dryRun: this.dryRunMode,
        signal: this.abort?.signal ?? new AbortController().signal,
        slot,
        onStatus: (updated) => {
          this.assignSlot(slot, updated)
          this.deps.queue.recountBatch(updated.batchId)
          this.emit()
        },
        waitWhilePaused: () => this.waitIfPaused(),
        waitForManual: (current) => this.waitForManual(current)
      })
      return result
    } finally {
      this.activeProfiles.delete(task.profileId)
      this.clearSlot(slot)
      this.emit()
    }
  }

  private async waitUntilPairClosed(batchId: string, pairIndex: number): Promise<void> {
    this.barrier = { active: true, pairIndex, remainingMs: 0, kind: 'pair-close' }
    this.emit()
    const signal = this.abort?.signal
    while (true) {
      const pairTasks = this.deps.queue.listTasks(batchId).filter((task) => task.pairIndex === pairIndex)
      const open = pairTasks.filter((task) => !this.isTerminal(task.status))
      const stillActive = pairTasks.filter((task) => this.activeProfiles.has(task.profileId))
      if (open.length === 0 && stillActive.length === 0) {
        if (this.browser) {
          for (const task of pairTasks) {
            const active = await this.browser.isProfileActive(task.profileId, batchId)
            if (active) {
              throw new Error(`Барьер закрытия: профиль ${task.profileId} всё ещё активен`)
            }
          }
        }
        this.barrier = { active: false, pairIndex: null, remainingMs: 0, kind: null }
        this.emit()
        return
      }
      if (this.emergency && stillActive.length === 0 && open.every((task) => task.status === 'PENDING')) {
        this.barrier = { active: false, pairIndex: null, remainingMs: 0, kind: null }
        return
      }
      await this.sleepSafe(150, signal)
    }
  }

  private async waitWithBarrier(
    pairIndex: number,
    kind: BarrierState['kind'],
    durationMs: number
  ): Promise<void> {
    const started = Date.now()
    this.barrier = { active: true, pairIndex, remainingMs: durationMs, kind }
    this.emit()
    while (Date.now() - started < durationMs) {
      if (this.emergency) {
        break
      }
      await this.waitIfPaused()
      const remainingMs = Math.max(0, durationMs - (Date.now() - started))
      this.barrier = { active: true, pairIndex, remainingMs, kind }
      this.emit()
      await this.sleepSafe(Math.min(200, remainingMs), this.abort?.signal)
    }
    this.barrier = { active: false, pairIndex: null, remainingMs: 0, kind: null }
    this.emit()
  }

  private waitForManual(task: Task): Promise<ManualAction> {
    return new Promise<ManualAction>((resolve, reject) => {
      const signal = this.abort?.signal
      const onAbort = (): void => {
        this.manualWaiters.delete(task.id)
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
      }
      if (signal?.aborted) {
        onAbort()
        return
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      this.manualWaiters.set(task.id, (action) => {
        signal?.removeEventListener('abort', onAbort)
        resolve(action)
      })
    })
  }

  private async waitIfPaused(): Promise<void> {
    while (this.paused && !this.emergency) {
      await new Promise<void>((resolve) => {
        this.pauseWaiters.push(resolve)
      })
    }
  }

  private async sleepSafe(ms: number, signal?: AbortSignal): Promise<void> {
    const sleeper = this.deps.sleepFn ?? sleep
    try {
      await sleeper(ms, signal)
    } catch (error) {
      if (!isAbortError(error)) {
        throw error
      }
    }
  }

  private assignSlot(slot: 0 | 1, task: Task): void {
    const profile = this.deps.allowlist.get(task.profileId)
    this.slots[slot] = {
      slot,
      taskId: task.id,
      profileId: task.profileId,
      label: profile?.label ?? task.profileId,
      status: task.status,
      startedAt: task.startedAt,
      plannedDurationSec: task.plannedDurationSec
    }
  }

  private clearSlot(slot: 0 | 1): void {
    this.slots[slot] = EMPTY_SLOT(slot)
  }

  private isTerminal(status: TaskStatus): boolean {
    return status === 'CLOSED' || status === 'SKIPPED' || status === 'ERROR'
  }

  private estimateEta(tasks: Task[]): number | null {
    if (!this.running || tasks.length === 0) {
      return null
    }
    const settings = this.deps.settings.get()
    const remaining = tasks.filter((task) => !this.isTerminal(task.status)).length
    if (remaining === 0) {
      return 0
    }
    const avgTask =
      (settings.timings.taskDurationSec.min + settings.timings.taskDurationSec.max) / 2 +
      (settings.timings.postTaskWaitSec.min + settings.timings.postTaskWaitSec.max) / 2
    const avgCooldown =
      (settings.timings.cooldownBetweenPairsSec.min + settings.timings.cooldownBetweenPairsSec.max) / 2
    const remainingPairs = Math.ceil(remaining / MAX_CONCURRENCY)
    return Math.round(remainingPairs * avgTask + Math.max(0, remainingPairs - 1) * avgCooldown)
  }

  private emit(): void {
    this.deps.onChange?.(this.getSnapshot())
  }
}

export function isActiveStatus(status: TaskStatus): boolean {
  return ACTIVE_TASK_STATUSES.includes(status)
}

export function createLiveBrowserClient(
  guard: AllowlistGuard,
  settings: SettingsRepo
): BrowserClient {
  return new BrowserClient(guard, () => settings.get())
}
