import { afterEach, describe, expect, it } from 'vitest'
import type { AllowlistGuard } from '../src/main/api/allowlistGuard'
import { DryRunBrowserClient, type BrowserApi } from '../src/main/api/browserClient'
import type { ApiPingResult } from '../src/shared/types'
import { createTestContext, FAST_SETTINGS, seedProfiles, type TestContext } from './helpers'

class TrackingBrowserClient implements BrowserApi {
  readonly started: string[] = []
  readonly stopped: string[] = []
  readonly startTimes = new Map<string, number>()
  readonly closeTimes = new Map<string, number>()
  maxActive = 0
  private readonly inner: DryRunBrowserClient
  private readonly active = new Set<string>()

  constructor(guard: AllowlistGuard) {
    this.inner = new DryRunBrowserClient(guard)
  }

  ping(): Promise<ApiPingResult> {
    return this.inner.ping()
  }

  async startProfile(profileId: string, batchId?: string | null): Promise<void> {
    await this.inner.startProfile(profileId, batchId)
    this.active.add(profileId)
    this.maxActive = Math.max(this.maxActive, this.active.size)
    this.started.push(profileId)
    this.startTimes.set(profileId, Date.now())
  }

  async stopProfile(profileId: string, batchId?: string | null): Promise<void> {
    await this.inner.stopProfile(profileId, batchId)
    this.active.delete(profileId)
    this.stopped.push(profileId)
    this.closeTimes.set(profileId, Date.now())
  }

  isProfileActive(profileId: string, batchId?: string | null): Promise<boolean> {
    return this.inner.isProfileActive(profileId, batchId)
  }

  connectPuppeteer(profileId: string, batchId?: string | null, wsUrl?: string): Promise<void> {
    return this.inner.connectPuppeteer(profileId, batchId, wsUrl)
  }

  disconnectPuppeteer(profileId: string, batchId?: string | null): Promise<void> {
    return this.inner.disconnectPuppeteer(profileId, batchId)
  }

  gotoUrl(profileId: string, url: string, batchId?: string | null): Promise<void> {
    return this.inner.gotoUrl(profileId, url, batchId)
  }

  waitForSelector(
    profileId: string,
    selector: string,
    timeoutMs: number,
    batchId?: string | null,
    scrollIntoView?: boolean
  ): Promise<void> {
    return this.inner.waitForSelector(profileId, selector, timeoutMs, batchId, scrollIntoView)
  }

  clickSelector(
    profileId: string,
    selector: string,
    options: { timeoutMs: number; force?: boolean; scrollIntoView?: boolean },
    batchId?: string | null
  ): Promise<void> {
    return this.inner.clickSelector(profileId, selector, options, batchId)
  }

  inspectPage(profileId: string, selectors: string[], batchId?: string | null) {
    return this.inner.inspectPage(profileId, selectors, batchId)
  }

  captureScreenshot(profileId: string, filePath: string, batchId?: string | null): Promise<void> {
    return this.inner.captureScreenshot(profileId, filePath, batchId)
  }

  async waitUntilClosed(profileId: string, batchId?: string | null, timeoutMs?: number): Promise<void> {
    await this.inner.waitUntilClosed(profileId, batchId, timeoutMs)
    this.active.delete(profileId)
    if (!this.closeTimes.has(profileId)) {
      this.closeTimes.set(profileId, Date.now())
    }
  }
}

describe('QueueScheduler', () => {
  let ctx: TestContext
  let tracker: TrackingBrowserClient | null = null

  afterEach(async () => {
    if (ctx?.scheduler.isRunning()) {
      await ctx.scheduler.emergencyStop()
    }
    ctx?.close()
    tracker = null
  })

  it('для 10 задач держит не больше 2 одновременно активных профилей', async () => {
    ctx = createTestContext({
      settings: FAST_SETTINGS,
      createDryRunClient: (guard) => {
        tracker = new TrackingBrowserClient(guard)
        return tracker
      }
    })
    const ids = seedProfiles(ctx, 10)
    const { batch } = ctx.queue.createBatch('ten', ids)

    await ctx.scheduler.start(batch.id)
    await ctx.scheduler.waitForIdle()

    const finished = ctx.queue.getBatch(batch.id)
    expect(finished?.status).toBe('COMPLETED')
    expect(tracker?.maxActive).toBeLessThanOrEqual(2)
    expect(tracker?.started).toHaveLength(10)
    expect(ctx.queue.listTasks(batch.id).every((task) => task.status === 'CLOSED')).toBe(true)
  })

  it('не стартует пару 2, пока оба профиля пары 1 не закрыты', async () => {
    ctx = createTestContext({
      settings: {
        ...FAST_SETTINGS,
        timings: {
          ...FAST_SETTINGS.timings,
          taskDurationSec: { min: 1, max: 1 },
          cooldownBetweenPairsSec: { min: 0, max: 0 }
        }
      },
      createDryRunClient: (guard) => {
        tracker = new TrackingBrowserClient(guard)
        return tracker
      }
    })
    const ids = seedProfiles(ctx, 4)
    const { batch } = ctx.queue.createBatch('pairs', ids)
    const tasks = ctx.queue.listTasks(batch.id)
    const pair1 = tasks.filter((task) => task.pairIndex === 0).map((task) => task.profileId)
    const pair2 = tasks.filter((task) => task.pairIndex === 1).map((task) => task.profileId)

    await ctx.scheduler.start(batch.id)
    await ctx.scheduler.waitForIdle()

    const pair1ClosedAt = Math.max(...pair1.map((id) => tracker?.closeTimes.get(id) ?? 0))
    const pair2StartedAt = Math.min(...pair2.map((id) => tracker?.startTimes.get(id) ?? Number.POSITIVE_INFINITY))
    expect(pair1ClosedAt).toBeGreaterThan(0)
    expect(pair2StartedAt).toBeGreaterThanOrEqual(pair1ClosedAt)
  })

  it('Emergency Stop закрывает только активные профили текущего запуска', async () => {
    ctx = createTestContext({
      settings: {
        ...FAST_SETTINGS,
        timings: {
          ...FAST_SETTINGS.timings,
          taskDurationSec: { min: 8, max: 8 },
          postTaskWaitSec: { min: 0, max: 0 },
          secondSlotStartDelaySec: { min: 0, max: 0 }
        }
      },
      createDryRunClient: (guard) => {
        tracker = new TrackingBrowserClient(guard)
        return tracker
      }
    })
    const ids = seedProfiles(ctx, 6)
    const { batch } = ctx.queue.createBatch('stop', ids)

    await ctx.scheduler.start(batch.id)

    const startedAt = Date.now()
    while ((tracker?.started.length ?? 0) < 1 && Date.now() - startedAt < 3000) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(tracker?.started.length).toBeGreaterThan(0)

    const activeBeforeStop = [...(tracker?.started ?? [])].filter(
      (id) => !tracker?.stopped.includes(id)
    )
    const neverStarted = ids.filter((id) => !tracker?.started.includes(id))

    await ctx.scheduler.emergencyStop()

    expect(neverStarted.length).toBeGreaterThan(0)
    for (const id of neverStarted) {
      expect(tracker?.started).not.toContain(id)
      expect(tracker?.stopped).not.toContain(id)
    }
    for (const id of activeBeforeStop) {
      expect(tracker?.stopped).toContain(id)
    }

    const finished = ctx.queue.getBatch(batch.id)
    expect(finished?.status).toBe('STOPPED')
    const tasks = ctx.queue.listTasks(batch.id)
    expect(tasks.some((task) => task.status === 'SKIPPED')).toBe(true)
    expect(tasks.filter((task) => neverStarted.includes(task.profileId)).every((task) => task.status === 'SKIPPED' || task.status === 'PENDING')).toBe(true)
  })
})
