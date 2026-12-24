import { afterEach, describe, expect, it } from 'vitest'
import { confirmScreenshotImport } from '../src/main/screenshotImport'
import { parseScreenshotText } from '../src/shared/screenshotParser'
import { createTestContext, type TestContext } from './helpers'

const SAMPLE_OCR = `
AdsPower Profiles
QA Account Alpha    k1ab2cd
QA Account Beta
7654321
noise token abc
k1ab2cd
foreign
`

describe('screenshot parser', () => {
  it('извлекает буквенно-цифровые ID 6–12 и числовые ID вместе с именами рядом', () => {
    const parsed = parseScreenshotText(SAMPLE_OCR)
    expect(parsed.map((item) => item.id)).toEqual(['k1ab2cd', '7654321'])
    expect(parsed[0]?.label).toBe('QA Account Alpha')
    expect(parsed[1]?.label).toBe('QA Account Beta')
  })

  it('учитывает настраиваемый regex', () => {
    const parsed = parseScreenshotText('env-alpha-01 env-beta-02 skip', String.raw`\benv-[a-z]+-\d{2}\b`)
    expect(parsed.map((item) => item.id)).toEqual(['env-alpha-01', 'env-beta-02'])
  })
})

describe('screenshot import confirmation', () => {
  let ctx: TestContext

  afterEach(() => {
    ctx?.close()
  })

  it('без подтверждения allowlist не меняется', () => {
    ctx = createTestContext()
    const parsed = parseScreenshotText(SAMPLE_OCR)
    expect(parsed.length).toBeGreaterThan(0)
    expect(ctx.allowlist.list()).toHaveLength(0)
    expect(ctx.logs.list({ category: 'IMPORT_FROM_SCREENSHOT' })).toHaveLength(0)
  })

  it('подтверждение добавляет только выбранные ID и пишет IMPORT_FROM_SCREENSHOT', () => {
    ctx = createTestContext()
    const parsed = parseScreenshotText(SAMPLE_OCR)
    const selected = parsed.filter((item) => item.id === 'k1ab2cd')

    const saved = confirmScreenshotImport(
      ctx.allowlist,
      ctx.logs,
      selected.map((item) => ({ id: item.id, label: item.label ?? undefined }))
    )

    expect(saved).toHaveLength(1)
    expect(ctx.allowlist.has('k1ab2cd')).toBe(true)
    expect(ctx.allowlist.has('7654321')).toBe(false)
    expect(ctx.allowlist.list()).toHaveLength(1)

    const events = ctx.logs.list({ category: 'IMPORT_FROM_SCREENSHOT' })
    expect(events).toHaveLength(1)
    expect(events[0]?.message).toContain('IMPORT_FROM_SCREENSHOT')
    expect(events[0]?.message).toContain('1')
  })
})
