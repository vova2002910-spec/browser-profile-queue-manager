import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AllowedProfile, AppSettings, ManualAction, Task } from '../../shared/types'
import type { AllowlistGuard } from '../api/allowlistGuard'
import type { BrowserApi } from '../api/browserClient'
import { ProxyChecker } from '../proxy/checker'
import { isAbortError, randomInt, sleep } from '../queue/timing'
import type { AllowlistRepo } from '../storage/allowlistRepo'
import type { LogsRepo } from '../storage/logsRepo'
import type { QueueRepo } from '../storage/queueRepo'
import type { TaskPlugin } from './plugins/base'
import { SessionCheckPlugin } from './plugins/sessionCheck'
import { isScenarioHaltError, ScenarioRunner } from './scenarioRunner'

export interface TaskRunnerDeps {
  guard: AllowlistGuard
  allowlist: AllowlistRepo
  queue: QueueRepo
  logs: LogsRepo
  checker: ProxyChecker
  plugins?: TaskPlugin[]
  screenshotsDir?: string
}

export interface RunTaskOptions {
  task: Task
  settings: AppSettings
  browser: BrowserApi
  dryRun: boolean
  signal: AbortSignal
  slot: 0 | 1
  onStatus?: (task: Task) => void
  waitWhilePaused?: () => Promise<void>
  waitForManual?: (task: Task, slot: 0 | 1) => Promise<ManualAction>
}

export class TaskRunner {
  private readonly plugins: TaskPlugin[]
  private readonly scenarioRunner = new ScenarioRunner()

  constructor(private readonly deps: TaskRunnerDeps) {
    this.plugins = deps.plugins ?? [new SessionCheckPlugin()]
  }

  async run(options: RunTaskOptions): Promise<Task> {
    const { settings, browser, dryRun, signal } = options
    let task = this.deps.queue.getTask(options.task.id) ?? options.task
    const profile = this.requireAllowedProfile(task)

    const emit = (next: Task): Task => {
      options.onStatus?.(next)
      return next
    }

    const setStatus = (
      status: Task['status'],
      extra: Partial<Pick<Task, 'plannedDurationSec' | 'errorMessage' | 'startedAt' | 'closedAt'>> = {}
    ): Task => {
      task = this.deps.queue.updateTask(task.id, { status, ...extra })
      return emit(task)
    }

    const wait = async (ms: number): Promise<void> => {
      const started = Date.now()
      while (Date.now() - started < ms) {
        if (signal.aborted) {
          throw Object.assign(new Error('aborted'), { name: 'AbortError' })
        }
        if (options.waitWhilePaused) {
          await options.waitWhilePaused()
        }
        const remaining = ms - (Date.now() - started)
        await sleep(Math.min(200, Math.max(0, remaining)), signal)
      }
    }

    try {
      this.deps.guard.allowlistGuard(task.profileId, task.batchId)
      setStatus('CHECKING_PROXY', { startedAt: new Date().toISOString(), errorMessage: null })

      if (settings.verifyProxyBeforeStart) {
        this.deps.logs.insert({
          level: 'INFO',
          profileId: task.profileId,
          batchId: task.batchId,
          category: 'proxy',
          message: dryRun
            ? 'Dry-Run: проверка прокси симулируется'
            : 'Проверка доступности прокси перед запуском'
        })
        if (dryRun) {
          this.deps.allowlist.updateProxyResult(profile.id, 'ok', profile.lastIp ?? '127.0.0.1')
        } else {
          const result = await this.deps.checker.check(profile)
          this.deps.allowlist.updateProxyResult(profile.id, result.ok ? 'ok' : 'fail', result.ip)
          if (!result.ok) {
            throw new Error(result.error || 'Прокси недоступен')
          }
          this.deps.logs.insert({
            level: 'INFO',
            profileId: task.profileId,
            batchId: task.batchId,
            category: 'proxy',
            message: `Прокси доступен, внешний IP ${result.ip}`,
            meta: { latencyMs: result.latencyMs }
          })
        }
      }

      const plannedDurationSec = randomInt(
        settings.timings.taskDurationSec.min,
        settings.timings.taskDurationSec.max
      )
      setStatus('STARTING', { plannedDurationSec })
      this.deps.logs.insert({
        level: 'INFO',
        profileId: task.profileId,
        batchId: task.batchId,
        category: 'runner',
        message: dryRun
          ? `Dry-Run: симуляция запуска профиля в слоте ${options.slot + 1}`
          : `Запуск профиля в слоте ${options.slot + 1}`
      })

      await browser.startProfile(task.profileId, task.batchId)
      await browser.connectPuppeteer(task.profileId, task.batchId)
      task = this.deps.queue.updateTask(task.id, { status: 'RUNNING', plannedDurationSec })
      emit(task)

      if (settings.scenario.enabled) {
        await this.scenarioRunner.run({
          task,
          profile,
          settings,
          browser,
          logs: this.deps.logs,
          guard: this.deps.guard,
          allowlist: this.deps.allowlist,
          dryRun,
          signal,
          slot: options.slot,
          screenshotsDir: this.deps.screenshotsDir ?? join(tmpdir(), 'queue-manager-screenshots'),
          wait,
          setStatus: (status) => setStatus(status),
          waitForManual: options.waitForManual
        })
      } else {
        const pluginCtx = {
          task,
          profile,
          settings,
          browser,
          logs: this.deps.logs,
          dryRun,
          signal,
          wait
        }
        for (const plugin of this.plugins) {
          await plugin.run({ ...pluginCtx, task })
        }
      }

      if (!settings.scenario.enabled) {
        const postWaitSec = randomInt(settings.timings.postTaskWaitSec.min, settings.timings.postTaskWaitSec.max)
        setStatus('WAITING_COOLDOWN')
        this.deps.logs.insert({
          level: 'INFO',
          profileId: task.profileId,
          batchId: task.batchId,
          category: 'runner',
          message: `Пауза после задачи ${postWaitSec} с`
        })
        await wait(postWaitSec * 1000)
      }

      await this.closeProfile(task, browser, dryRun, setStatus)
      this.deps.allowlist.updateRunStatus(task.profileId, 'CLOSED')
      return task
    } catch (error) {
      const aborted = isAbortError(error) || signal.aborted
      const halted = isScenarioHaltError(error)
      try {
        await browser.disconnectPuppeteer(task.profileId, task.batchId).catch(() => undefined)
        await this.closeProfile(task, browser, dryRun, setStatus)
      } catch (closeError) {
        this.deps.logs.insert({
          level: 'ERROR',
          profileId: task.profileId,
          batchId: task.batchId,
          category: 'runner',
          message: closeError instanceof Error ? closeError.message : 'Не удалось закрыть профиль'
        })
      }

      if (halted) {
        const status = error.kind === 'CLOSED' ? 'CLOSED' : 'SKIPPED'
        task = this.deps.queue.updateTask(task.id, {
          status,
          closedAt: new Date().toISOString(),
          errorMessage: error.message
        })
        if (error.kind === 'CHECKPOINT' || error.kind === 'AUTH_REQUIRED') {
          this.deps.allowlist.updateRunStatus(task.profileId, error.kind)
        } else {
          this.deps.allowlist.updateRunStatus(task.profileId, status)
        }
        this.deps.logs.insert({
          level: 'WARN',
          profileId: task.profileId,
          batchId: task.batchId,
          category: 'scenario',
          message: `${error.message}. Очередь продолжает работу.`,
          meta: { kind: error.kind, screenshotPath: error.screenshotPath }
        })
        emit(task)
        return task
      }

      if (aborted) {
        task = this.deps.queue.updateTask(task.id, {
          status: 'CLOSED',
          closedAt: new Date().toISOString(),
          errorMessage: 'Остановлено аварийно'
        })
        this.deps.allowlist.updateRunStatus(task.profileId, 'STOPPED')
        emit(task)
        return task
      }

      const message = error instanceof Error ? error.message : 'Ошибка выполнения задачи'
      task = this.deps.queue.updateTask(task.id, {
        status: 'ERROR',
        closedAt: new Date().toISOString(),
        errorMessage: message
      })
      this.deps.allowlist.updateRunStatus(task.profileId, 'ERROR')
      this.deps.logs.insert({
        level: 'ERROR',
        profileId: task.profileId,
        batchId: task.batchId,
        category: 'runner',
        message
      })
      emit(task)
      return task
    }
  }

  async emergencyClose(
    profileId: string,
    batchId: string,
    browser: BrowserApi,
    dryRun: boolean
  ): Promise<void> {
    this.deps.guard.allowlistGuard(profileId, batchId)
    this.deps.logs.insert({
      level: 'WARN',
      profileId,
      batchId,
      category: 'scheduler',
      message: dryRun
        ? 'Dry-Run: аварийное закрытие активного профиля текущего запуска'
        : 'Аварийное закрытие активного профиля текущего запуска'
    })
    const active = await browser.isProfileActive(profileId, batchId)
    if (active) {
      await browser.stopProfile(profileId, batchId)
    }
    await browser.waitUntilClosed(profileId, batchId)
  }

  private requireAllowedProfile(task: Task): AllowedProfile {
    this.deps.guard.allowlistGuard(task.profileId, task.batchId)
    const profile = this.deps.allowlist.get(task.profileId)
    if (!profile) {
      throw new Error(`Профиль ${task.profileId} отсутствует в allowed_profiles`)
    }
    return profile
  }

  private async closeProfile(
    task: Task,
    browser: BrowserApi,
    dryRun: boolean,
    setStatus: (
      status: Task['status'],
      extra?: Partial<Pick<Task, 'plannedDurationSec' | 'errorMessage' | 'startedAt' | 'closedAt'>>
    ) => Task
  ): Promise<void> {
    const current = this.deps.queue.getTask(task.id)
    if (current && (current.status === 'CLOSED' || current.status === 'ERROR' || current.status === 'SKIPPED')) {
      const stillActive = await browser.isProfileActive(task.profileId, task.batchId).catch(() => false)
      if (!stillActive) {
        return
      }
    }

    setStatus('STOPPING')
    this.deps.logs.insert({
      level: 'INFO',
      profileId: task.profileId,
      batchId: task.batchId,
      category: 'runner',
      message: dryRun ? 'Dry-Run: закрытие профиля' : 'Закрытие профиля'
    })

    await browser.disconnectPuppeteer(task.profileId, task.batchId).catch(() => undefined)
    const active = await browser.isProfileActive(task.profileId, task.batchId)
    if (active) {
      await browser.stopProfile(task.profileId, task.batchId)
    }
    await browser.waitUntilClosed(task.profileId, task.batchId)

    const latest = this.deps.queue.getTask(task.id)
    if (latest && latest.status !== 'ERROR') {
      setStatus('CLOSED', { closedAt: new Date().toISOString() })
    }
  }
}
