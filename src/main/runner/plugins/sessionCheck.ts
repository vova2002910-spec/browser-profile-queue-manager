import type { TaskPlugin, TaskPluginContext } from './base'

export class SessionCheckPlugin implements TaskPlugin {
  readonly id = 'session-check'
  readonly title = 'Проверка сессии'

  async run(ctx: TaskPluginContext): Promise<void> {
    const activeAfterStart = await ctx.browser.isProfileActive(ctx.task.profileId, ctx.task.batchId)
    if (!activeAfterStart) {
      throw new Error(`Профиль ${ctx.task.profileId} не активен после запуска`)
    }

    ctx.logs.insert({
      level: 'INFO',
      profileId: ctx.task.profileId,
      batchId: ctx.task.batchId,
      category: 'plugin',
      message: ctx.dryRun
        ? 'Dry-Run: сессия профиля подтверждена без обращения к Local API'
        : 'Сессия профиля активна, начинается окно работы',
      meta: { plugin: this.id, plannedDurationSec: ctx.task.plannedDurationSec }
    })

    const durationMs = Math.max(0, (ctx.task.plannedDurationSec ?? 0) * 1000)
    await ctx.wait(durationMs)

    const stillActive = await ctx.browser.isProfileActive(ctx.task.profileId, ctx.task.batchId)
    if (!stillActive) {
      throw new Error(`Профиль ${ctx.task.profileId} закрылся до окончания окна работы`)
    }
  }
}
