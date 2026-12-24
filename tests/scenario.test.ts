import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AllowlistViolationError } from '../src/main/api/allowlistGuard'
import { DryRunBrowserClient } from '../src/main/api/browserClient'
import {
  applyScenarioPreset,
  buildManualConfirmSteps,
  buildSessionWarmupSteps,
  detectSessionIssue,
  interpolateScenarioUrl
} from '../src/shared/scenario'
import { DEFAULT_CHECK_SESSION } from '../src/shared/scenario'
import { createTestContext, FAST_SETTINGS, type TestContext } from './helpers'

describe('scenario constructor', () => {
  let ctx: TestContext

  afterEach(async () => {
    if (ctx?.scheduler.isRunning()) {
      await ctx.scheduler.emergencyStop()
    }
    ctx?.close()
  })

  it('пресет A собирает прогрев сессии с плейсхолдером uid', () => {
    const steps = buildSessionWarmupSteps(500, 900)
    expect(steps.map((step) => step.type)).toEqual([
      'goto',
      'checkSession',
      'wait',
      'goto',
      'checkSession',
      'wait'
    ])
    expect(steps[0]?.url).toBe('https://www.facebook.com/profile.php?id={uid}')
    expect(steps[3]?.url).toBe('https://adsmanager.facebook.com/adsmanager')
  })

  it('пресет B ждёт целевой элемент и ручное подтверждение', () => {
    const steps = buildManualConfirmSteps('https://example.test/target?id={uid}', '[role="main"]', 4000)
    expect(steps.map((step) => step.type)).toEqual(['goto', 'waitForSelector', 'pauseForManual'])
    expect(steps[0]?.url).toContain('{uid}')
    expect(steps[1]?.selector).toBe('[role="main"]')
  })

  it('подставляет {uid} и {name} в URL', () => {
    expect(
      interpolateScenarioUrl('https://example.test/{name}?id={uid}', { uid: '10001', name: 'Alpha' })
    ).toBe('https://example.test/Alpha?id=10001')
  })

  it('checkSession отличает логин и чекпоинт', () => {
    expect(
      detectSessionIssue(
        {
          url: 'https://www.facebook.com/login.php',
          title: 'Log in',
          text: 'Log in to Facebook',
          matchedSelectors: ['#login_form']
        },
        DEFAULT_CHECK_SESSION
      )
    ).toBe('AUTH_REQUIRED')
    expect(
      detectSessionIssue(
        {
          url: 'https://www.facebook.com/checkpoint/block',
          title: 'Checkpoint',
          text: 'Confirm your identity',
          matchedSelectors: ['#checkpointSubmitButton']
        },
        DEFAULT_CHECK_SESSION
      )
    ).toBe('CHECKPOINT')
    expect(
      detectSessionIssue(
        {
          url: 'https://www.facebook.com/profile.php?id=1',
          title: 'Profile',
          text: 'Welcome back',
          matchedSelectors: []
        },
        DEFAULT_CHECK_SESSION
      )
    ).toBeNull()
  })

  it('чужой ID на шаге сценария не уходит в сеть и пишет BLOCKED_BY_ALLOWLIST', async () => {
    ctx = createTestContext()
    ctx.allowlist.upsert({ id: 'allowed-1', label: 'Разрешённый', uid: '10001', enabledForQueue: true })
    const client = new DryRunBrowserClient(ctx.guard)
    await client.startProfile('allowed-1')
    await expect(client.gotoUrl('foreign-99', 'https://www.facebook.com/')).rejects.toBeInstanceOf(
      AllowlistViolationError
    )
    await expect(client.inspectPage('foreign-99', ['#email'])).rejects.toBeInstanceOf(AllowlistViolationError)
    await expect(client.captureScreenshot('foreign-99', join(tmpdir(), 'nope.png'))).rejects.toBeInstanceOf(
      AllowlistViolationError
    )
    expect(client.gotoCalls).toEqual([])
    expect(ctx.logs.list({ level: 'BLOCKED_BY_ALLOWLIST' }).length).toBeGreaterThanOrEqual(3)
  })

  it('checkSession останавливает только проблемный профиль и не роняет очередь', async () => {
    ctx = createTestContext({
      settings: {
        ...FAST_SETTINGS,
        scenario: {
          ...FAST_SETTINGS.scenario,
          enabled: true,
          presetId: 'custom',
          name: 'Проверка',
          pauseMinMs: 0,
          pauseMaxMs: 0,
          steps: [
            { id: 'g1', type: 'goto', url: 'https://www.facebook.com/profile.php?id={uid}' },
            { id: 'c1', type: 'checkSession' }
          ]
        }
      },
      createDryRunClient: (guard) => {
        const dry = new DryRunBrowserClient(guard)
        dry.pageFactory = (profileId, url) => {
          if (profileId === 'profile-01') {
            return {
              url: 'https://www.facebook.com/login.php',
              title: 'Log in',
              text: 'Log in to Facebook',
              selectors: new Set(['#login_form', 'input[name="email"]'])
            }
          }
          return { url, title: 'Profile', text: 'Welcome', selectors: new Set(['[role="main"]']) }
        }
        return dry
      }
    })
    ctx.allowlist.upsert({ id: 'profile-01', label: 'Alpha', uid: '10001', enabledForQueue: true })
    ctx.allowlist.upsert({ id: 'profile-02', label: 'Beta', uid: '10002', enabledForQueue: true })

    const { batch } = ctx.queue.createBatch('session', ['profile-01', 'profile-02'])
    await ctx.scheduler.start(batch.id)
    await ctx.scheduler.waitForIdle()

    const finished = ctx.queue.getBatch(batch.id)
    expect(finished?.status).toBe('COMPLETED')
    const tasks = ctx.queue.listTasks(batch.id)
    expect(tasks.find((task) => task.profileId === 'profile-01')?.status).toBe('SKIPPED')
    expect(tasks.find((task) => task.profileId === 'profile-02')?.status).toBe('CLOSED')
    expect(ctx.allowlist.get('profile-01')?.lastStatus).toBe('AUTH_REQUIRED')
    expect(ctx.logs.list({ search: 'AUTH_REQUIRED' }).length).toBeGreaterThan(0)
    expect(ctx.logs.list({ category: 'audit' }).some((entry) => entry.metaJson?.includes('screenshotPath'))).toBe(
      true
    )
  })

  it('pauseForManual ждёт Продолжить и не превышает 2 слота', async () => {
    let dry: DryRunBrowserClient | null = null
    ctx = createTestContext({
      settings: {
        ...FAST_SETTINGS,
        scenario: {
          ...applyScenarioPreset('manual-confirm', {
            ...FAST_SETTINGS.scenario,
            enabled: true,
            pauseMinMs: 0,
            pauseMaxMs: 0,
            targetUrl: 'https://example.test/target?id={uid}',
            targetSelector: '[role="main"]'
          }),
          enabled: true
        }
      },
      createDryRunClient: (guard) => {
        dry = new DryRunBrowserClient(guard)
        return dry
      }
    })
    ctx.allowlist.upsert({ id: 'profile-01', label: 'Alpha', uid: '10001', enabledForQueue: true })
    ctx.allowlist.upsert({ id: 'profile-02', label: 'Beta', uid: '10002', enabledForQueue: true })

    const { batch } = ctx.queue.createBatch('manual', ['profile-01', 'profile-02'])
    await ctx.scheduler.start(batch.id)

    const startedAt = Date.now()
    while (Date.now() - startedAt < 4000) {
      const waiting = ctx.queue.listTasks(batch.id).filter((task) => task.status === 'WAITING_MANUAL')
      if (waiting.length > 0) {
        expect(ctx.scheduler.getSnapshot().activeCount).toBeLessThanOrEqual(2)
        for (const task of waiting) {
          ctx.scheduler.resolveManual(task.id, 'continue')
        }
      }
      if (!ctx.scheduler.isRunning()) {
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    await ctx.scheduler.waitForIdle()

    expect(ctx.queue.getBatch(batch.id)?.status).toBe('COMPLETED')
    expect(ctx.queue.listTasks(batch.id).every((task) => task.status === 'CLOSED')).toBe(true)
    expect(ctx.logs.list({ search: 'Ручное действие' }).length).toBeGreaterThan(0)
  })
})
