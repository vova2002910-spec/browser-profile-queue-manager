import { afterEach, describe, expect, it } from 'vitest'
import { AllowlistViolationError } from '../src/main/api/allowlistGuard'
import { createTestContext, type TestContext } from './helpers'

describe('AllowlistGuard', () => {
  let ctx: TestContext

  afterEach(() => {
    ctx?.close()
  })

  it('пропускает profile_id из allowed_profiles', () => {
    ctx = createTestContext()
    ctx.allowlist.upsert({ id: 'allowed-1', label: 'Разрешённый' })

    expect(() => ctx.guard.assertProfileAllowed('allowed-1')).not.toThrow()
    expect(ctx.logs.list({ level: 'GUARD_BLOCK' })).toHaveLength(0)
  })

  it('бросает AllowlistViolationError для чужого ID и пишет GUARD_BLOCK', () => {
    ctx = createTestContext()
    ctx.allowlist.upsert({ id: 'allowed-1', label: 'Разрешённый' })

    expect(() => ctx.guard.assertProfileAllowed('foreign-99')).toThrow(AllowlistViolationError)

    const blocks = ctx.logs.list({ level: 'GUARD_BLOCK' })
    expect(blocks).toHaveLength(1)
    expect(blocks[0]?.profileId).toBe('foreign-99')
    expect(blocks[0]?.level).toBe('GUARD_BLOCK')
    expect(blocks[0]?.category).toBe('allowlist')
  })

  it('отклоняет пустой ID', () => {
    ctx = createTestContext()

    expect(() => ctx.guard.assertProfileAllowed('')).toThrow(AllowlistViolationError)
    expect(() => ctx.guard.assertProfileAllowed('   ')).toThrow(AllowlistViolationError)

    const blocks = ctx.logs.list({ level: 'GUARD_BLOCK' })
    expect(blocks.length).toBeGreaterThanOrEqual(2)
    expect(blocks.every((entry) => entry.level === 'GUARD_BLOCK')).toBe(true)
  })
})
