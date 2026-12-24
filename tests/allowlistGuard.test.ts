import { afterEach, describe, expect, it } from 'vitest'
import { AllowlistViolationError, allowlistGuard } from '../src/main/api/allowlistGuard'
import { createTestContext, type TestContext } from './helpers'

describe('AllowlistGuard', () => {
  let ctx: TestContext

  afterEach(() => {
    ctx?.close()
  })

  it('пропускает profile_id из allowed_profiles', () => {
    ctx = createTestContext()
    ctx.allowlist.upsert({ id: 'allowed-1', label: 'Разрешённый' })

    expect(() => allowlistGuard(ctx.guard, 'allowed-1')).not.toThrow()
    expect(ctx.logs.list({ level: 'BLOCKED_BY_ALLOWLIST' })).toHaveLength(0)
    expect(ctx.logs.list({ level: 'GUARD_BLOCK' })).toHaveLength(0)
  })

  it('бросает AllowlistViolationError для чужого ID и пишет BLOCKED_BY_ALLOWLIST', () => {
    ctx = createTestContext()
    ctx.allowlist.upsert({ id: 'allowed-1', label: 'Разрешённый' })

    expect(() => allowlistGuard(ctx.guard, 'foreign-99')).toThrow(AllowlistViolationError)

    const blocked = ctx.logs.list({ level: 'BLOCKED_BY_ALLOWLIST' })
    expect(blocked).toHaveLength(1)
    expect(blocked[0]?.profileId).toBe('foreign-99')
    expect(blocked[0]?.level).toBe('BLOCKED_BY_ALLOWLIST')
    expect(blocked[0]?.message).toContain('BLOCKED_BY_ALLOWLIST')
    expect(blocked[0]?.category).toBe('BLOCKED_BY_ALLOWLIST')

    const blocks = ctx.logs.list({ level: 'GUARD_BLOCK' })
    expect(blocks).toHaveLength(1)
    expect(blocks[0]?.message).toContain('BLOCKED_BY_ALLOWLIST')
  })

  it('отклоняет пустой ID', () => {
    ctx = createTestContext()

    expect(() => allowlistGuard(ctx.guard, '')).toThrow(AllowlistViolationError)
    expect(() => allowlistGuard(ctx.guard, '   ')).toThrow(AllowlistViolationError)

    const blocked = ctx.logs.list({ level: 'BLOCKED_BY_ALLOWLIST' })
    expect(blocked.length).toBeGreaterThanOrEqual(2)
    expect(blocked.every((entry) => entry.message.includes('BLOCKED_BY_ALLOWLIST'))).toBe(true)
  })

  it('пропускает ID, подтверждённый после импорта со скриншота', async () => {
    ctx = createTestContext()
    const { confirmScreenshotImport } = await import('../src/main/screenshotImport')
    confirmScreenshotImport(ctx.allowlist, ctx.logs, [{ id: 'k1ab2cd', label: 'QA Account Alpha' }])

    expect(() => allowlistGuard(ctx.guard, 'k1ab2cd')).not.toThrow()
    expect(() => allowlistGuard(ctx.guard, 'foreign-shot')).toThrow(AllowlistViolationError)
  })
})
