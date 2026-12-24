import { join } from 'node:path'
import { randomInt } from '../queue/timing'
import type { AllowlistGuard } from '../api/allowlistGuard'
import type { BrowserApi } from '../api/browserClient'
import type { AllowlistRepo } from '../storage/allowlistRepo'
import type { LogsRepo } from '../storage/logsRepo'
import {
  detectSessionIssue,
  interpolateScenarioUrl,
  resolveProfileUid,
  scenarioSelectors
} from '../../shared/scenario'
import type {
  AllowedProfile,
  AppSettings,
  ManualAction,
  ScenarioConfig,
  SessionIssueKind,
  Task,
  TaskStep
} from '../../shared/types'

export class ScenarioHaltError extends Error {
  readonly kind: SessionIssueKind | 'SKIPPED' | 'CLOSED'
  readonly screenshotPath: string | null

  constructor(kind: SessionIssueKind | 'SKIPPED' | 'CLOSED', message: string, screenshotPath: string | null = null) {
    super(message)
    this.name = 'ScenarioHaltError'
    this.kind = kind
    this.screenshotPath = screenshotPath
  }
}

export interface ScenarioRunContext {
  task: Task
  profile: AllowedProfile
  settings: AppSettings
  browser: BrowserApi
  logs: LogsRepo
  guard: AllowlistGuard
  allowlist: AllowlistRepo
  dryRun: boolean
  signal: AbortSignal
  slot: 0 | 1
  screenshotsDir: string
  wait: (ms: number) => Promise<void>
  setStatus: (status: Task['status']) => Task
  waitForManual?: (task: Task, slot: 0 | 1) => Promise<ManualAction>
}

function safeFilePart(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80)
}

export class ScenarioRunner {
  async run(ctx: ScenarioRunContext): Promise<void> {
    const scenario = ctx.settings.scenario
    if (!scenario.enabled || scenario.steps.length === 0) {
      return
    }

    ctx.logs.insert({
      level: 'INFO',
      profileId: ctx.task.profileId,
      batchId: ctx.task.batchId,
      category: 'scenario',
      message: ctx.dryRun
        ? `Dry-Run: сценарий «${scenario.name}» выполняется без Local API`
        : `Старт сценария «${scenario.name}»`,
      meta: { steps: scenario.steps.length, presetId: scenario.presetId, slot: ctx.slot }
    })

    for (const [index, step] of scenario.steps.entries()) {
      this.assertAllowed(ctx)
      if (ctx.signal.aborted) {
        throw Object.assign(new Error('aborted'), { name: 'AbortError' })
      }
      await this.runStep(ctx, scenario, step, index)
    }

    ctx.logs.insert({
      level: 'INFO',
      profileId: ctx.task.profileId,
      batchId: ctx.task.batchId,
      category: 'scenario',
      message: `Сценарий «${scenario.name}» завершён, слот будет закрыт по барьеру пары`
    })
  }

  private async runStep(
    ctx: ScenarioRunContext,
    scenario: ScenarioConfig,
    step: TaskStep,
    index: number
  ): Promise<void> {
    const label = `${index + 1}/${scenario.steps.length} ${step.type}`
    ctx.logs.insert({
      level: 'INFO',
      profileId: ctx.task.profileId,
      batchId: ctx.task.batchId,
      category: 'scenario',
      message: `Шаг ${label}`,
      meta: { stepId: step.id, type: step.type }
    })

    switch (step.type) {
      case 'goto':
        await this.goto(ctx, step)
        return
      case 'checkSession':
        await this.checkSession(ctx, scenario)
        return
      case 'waitForSelector':
        await this.waitForSelector(ctx, scenario, step)
        return
      case 'click':
        await this.click(ctx, scenario, step)
        return
      case 'wait':
        await this.pause(ctx, scenario, step)
        return
      case 'pauseForManual':
        await this.pauseForManual(ctx, step)
        return
      default:
        throw new Error(`Неизвестный шаг сценария`)
    }
  }

  private async goto(ctx: ScenarioRunContext, step: TaskStep): Promise<void> {
    const template = step.url?.trim() ?? ''
    if (!template) {
      throw new Error('Шаг goto не содержит URL')
    }
    const uid = resolveProfileUid(ctx.profile)
    if (template.includes('{uid}') && !uid) {
      throw new ScenarioHaltError(
        'SKIPPED',
        `Для профиля ${ctx.profile.id} не задан uid, переход по ${template} пропущен`
      )
    }
    const url = interpolateScenarioUrl(template, { uid, name: ctx.profile.label })
    this.assertAllowed(ctx)
    await ctx.browser.gotoUrl(ctx.task.profileId, url, ctx.task.batchId)
    ctx.logs.insert({
      level: 'INFO',
      profileId: ctx.task.profileId,
      batchId: ctx.task.batchId,
      category: 'scenario',
      message: ctx.dryRun ? `Dry-Run: переход ${url}` : `Переход ${url}`
    })
  }

  private async checkSession(ctx: ScenarioRunContext, scenario: ScenarioConfig): Promise<void> {
    this.assertAllowed(ctx)
    const page = await ctx.browser.inspectPage(
      ctx.task.profileId,
      scenarioSelectors(scenario.checkSession),
      ctx.task.batchId
    )
    const issue = detectSessionIssue(page, scenario.checkSession)
    if (!issue) {
      ctx.logs.insert({
        level: 'INFO',
        profileId: ctx.task.profileId,
        batchId: ctx.task.batchId,
        category: 'scenario',
        message: 'checkSession: экран логина и чекпоинт не обнаружены',
        meta: { url: page.url }
      })
      return
    }

    const screenshotPath = join(
      ctx.screenshotsDir,
      `${safeFilePart(ctx.task.profileId)}-${Date.now()}-${issue}.png`
    )
    this.assertAllowed(ctx)
    await ctx.browser.captureScreenshot(ctx.task.profileId, screenshotPath, ctx.task.batchId)
    ctx.allowlist.updateRunStatus(ctx.task.profileId, issue)
    ctx.logs.insert({
      level: 'WARN',
      profileId: ctx.task.profileId,
      batchId: ctx.task.batchId,
      category: 'audit',
      message: `checkSession: профиль помечен ${issue}, сценарий этого профиля остановлен`,
      meta: {
        audit: issue,
        url: page.url,
        screenshotPath,
        queueContinues: true
      }
    })
    throw new ScenarioHaltError(issue, `Сессия профиля требует внимания: ${issue}`, screenshotPath)
  }

  private async waitForSelector(
    ctx: ScenarioRunContext,
    scenario: ScenarioConfig,
    step: TaskStep
  ): Promise<void> {
    const selector = step.selector?.trim() ?? ''
    if (!selector) {
      throw new Error('Шаг waitForSelector не содержит селектор')
    }
    const timeoutMs = step.timeoutMs ?? scenario.defaultTimeoutMs
    this.assertAllowed(ctx)
    await ctx.browser.waitForSelector(
      ctx.task.profileId,
      selector,
      timeoutMs,
      ctx.task.batchId,
      Boolean(step.scrollIntoView)
    )
  }

  private async click(ctx: ScenarioRunContext, scenario: ScenarioConfig, step: TaskStep): Promise<void> {
    const selector = step.selector?.trim() ?? ''
    if (!selector) {
      throw new Error('Шаг click не содержит селектор')
    }
    this.assertAllowed(ctx)
    await ctx.browser.clickSelector(
      ctx.task.profileId,
      selector,
      {
        timeoutMs: step.timeoutMs ?? scenario.defaultTimeoutMs,
        force: Boolean(step.force),
        scrollIntoView: Boolean(step.scrollIntoView)
      },
      ctx.task.batchId
    )
  }

  private async pause(ctx: ScenarioRunContext, scenario: ScenarioConfig, step: TaskStep): Promise<void> {
    const minMs = step.minMs ?? scenario.pauseMinMs
    const maxMs = step.maxMs ?? scenario.pauseMaxMs
    const duration = randomInt(minMs, maxMs)
    ctx.logs.insert({
      level: 'INFO',
      profileId: ctx.task.profileId,
      batchId: ctx.task.batchId,
      category: 'scenario',
      message: `Пауза ${duration} мс`
    })
    await ctx.wait(duration)
  }

  private async pauseForManual(ctx: ScenarioRunContext, step: TaskStep): Promise<void> {
    ctx.setStatus('WAITING_MANUAL')
    ctx.logs.insert({
      level: 'INFO',
      profileId: ctx.task.profileId,
      batchId: ctx.task.batchId,
      category: 'scenario',
      message: step.message || 'Слот ждёт ручного подтверждения: Продолжить, Пропустить или Закрыть профиль',
      meta: { slot: ctx.slot, status: 'WAITING_MANUAL' }
    })
    if (!ctx.waitForManual) {
      throw new Error('Ручное подтверждение недоступно: нет обработчика слота')
    }
    const action = await ctx.waitForManual(ctx.task, ctx.slot)
    ctx.logs.insert({
      level: 'INFO',
      profileId: ctx.task.profileId,
      batchId: ctx.task.batchId,
      category: 'scenario',
      message: `Ручное действие слота: ${action}`,
      meta: { action, slot: ctx.slot }
    })
    if (action === 'continue') {
      ctx.setStatus('RUNNING')
      return
    }
    if (action === 'skip') {
      throw new ScenarioHaltError('SKIPPED', 'Шаг пропущен оператором')
    }
    throw new ScenarioHaltError('CLOSED', 'Профиль закрыт оператором')
  }

  private assertAllowed(ctx: ScenarioRunContext): void {
    ctx.guard.allowlistGuard(ctx.task.profileId, ctx.task.batchId)
  }
}

export function isScenarioHaltError(error: unknown): error is ScenarioHaltError {
  return error instanceof ScenarioHaltError
}
