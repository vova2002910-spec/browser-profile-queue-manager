import { afterEach, describe, expect, it, vi } from 'vitest'
import { AllowlistViolationError } from '../src/main/api/allowlistGuard'
import { BrowserClient, DryRunBrowserClient } from '../src/main/api/browserClient'
import { DEFAULT_CONVERTER_SETTINGS, convertAccountText } from '../src/shared/accountConverter'
import { createTestContext, FAST_SETTINGS, type TestContext } from './helpers'

describe('allowlist network guard', () => {
  let ctx: TestContext
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
    ctx?.close()
    vi.restoreAllMocks()
  })

  function liveClient(openSocket = vi.fn(async () => ({ close: vi.fn() }))): {
    client: BrowserClient
    openSocket: ReturnType<typeof vi.fn>
    fetchCalls: string[]
  } {
    const fetchCalls: string[] = []
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      fetchCalls.push(String(input))
      return new Response(JSON.stringify({ code: 0, data: { status: 'Inactive', ws: { puppeteer: 'ws://127.0.0.1:9222/devtools/browser/demo' } } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    }) as typeof fetch

    const client = new BrowserClient(ctx.guard, () => FAST_SETTINGS, openSocket)
    return { client, openSocket, fetchCalls }
  }

  it('чужой ID не уходит в сеть на start, stop, active и metadata', async () => {
    ctx = createTestContext()
    ctx.allowlist.upsert({ id: 'allowed-1', label: 'Разрешённый', enabledForQueue: true })
    const { client, fetchCalls } = liveClient()

    await expect(client.startProfile('foreign-99')).rejects.toBeInstanceOf(AllowlistViolationError)
    await expect(client.stopProfile('foreign-99')).rejects.toBeInstanceOf(AllowlistViolationError)
    await expect(client.isProfileActive('foreign-99')).rejects.toBeInstanceOf(AllowlistViolationError)
    await expect(client.queryProfileMetadata('foreign-99')).rejects.toBeInstanceOf(AllowlistViolationError)
    await expect(client.waitUntilClosed('foreign-99')).rejects.toBeInstanceOf(AllowlistViolationError)

    expect(fetchCalls).toEqual([])
    expect(ctx.logs.list({ level: 'BLOCKED_BY_ALLOWLIST' }).length).toBeGreaterThanOrEqual(5)
  })

  it('разрешённый ID вызывает только start/stop/active, без списочных эндпоинтов', async () => {
    ctx = createTestContext()
    ctx.allowlist.upsert({ id: 'allowed-1', label: 'Разрешённый', enabledForQueue: true })
    const { client, fetchCalls } = liveClient()

    await client.startProfile('allowed-1')
    await client.isProfileActive('allowed-1')
    await client.queryProfileMetadata('allowed-1')
    await client.stopProfile('allowed-1')

    expect(fetchCalls.length).toBeGreaterThan(0)
    expect(fetchCalls.every((url) => url.includes('user_id=allowed-1'))).toBe(true)
    expect(fetchCalls.some((url) => url.includes('/api/v1/user/list'))).toBe(false)
    expect(fetchCalls.some((url) => url.includes('/list'))).toBe(false)
  })

  it('WebSocket к ws.puppeteer блокируется для чужого ID и не открывается', async () => {
    ctx = createTestContext()
    ctx.allowlist.upsert({ id: 'allowed-1', label: 'Разрешённый', enabledForQueue: true })
    const { client, openSocket, fetchCalls } = liveClient()

    await expect(
      client.connectPuppeteer('foreign-99', null, 'ws://127.0.0.1:9222/devtools/browser/demo')
    ).rejects.toBeInstanceOf(AllowlistViolationError)

    const dry = new DryRunBrowserClient(ctx.guard, openSocket)
    await expect(
      dry.connectPuppeteer('foreign-99', null, 'ws://127.0.0.1:9222/devtools/browser/demo')
    ).rejects.toBeInstanceOf(AllowlistViolationError)

    expect(openSocket).not.toHaveBeenCalled()
    expect(fetchCalls).toEqual([])
    expect(dry.puppeteerConnects).toEqual([])
    expect(ctx.logs.list({ level: 'BLOCKED_BY_ALLOWLIST' }).some((entry) => entry.profileId === 'foreign-99')).toBe(true)
  })

  it('для разрешённого ID WebSocket открывается только после allowlistGuard', async () => {
    ctx = createTestContext()
    ctx.allowlist.upsert({ id: 'allowed-1', label: 'Разрешённый', enabledForQueue: true })
    const { client, openSocket } = liveClient()

    await client.connectPuppeteer('allowed-1', null, 'ws://127.0.0.1:9222/devtools/browser/demo')

    expect(openSocket).toHaveBeenCalledTimes(1)
    expect(openSocket).toHaveBeenCalledWith('ws://127.0.0.1:9222/devtools/browser/demo')
  })

  it('конвертер сам очередь и allowlist не наполняет', () => {
    ctx = createTestContext()
    const cookies = '[{"name":"c_user","value":"10001"}]'
    const result = convertAccountText(
      `demo_user|demo_pass|${cookies}|Mozilla/5.0|converted-uid-1`,
      DEFAULT_CONVERTER_SETTINGS
    )

    expect(result.validCount).toBe(1)
    expect(result.output).toContain('converted-uid-1')
    expect(ctx.allowlist.list()).toEqual([])
    expect(ctx.queue.listBatches()).toEqual([])
    expect(ctx.logs.list().some((entry) => entry.profileId === 'converted-uid-1')).toBe(false)
  })

  it('страница конвертера не вызывает очередь и allowlist API', async () => {
    const { readFile } = await import('node:fs/promises')
    const source = await readFile(new URL('../src/renderer/src/pages/Converter.tsx', import.meta.url), 'utf8')
    expect(source).not.toContain('window.api')
    expect(source).not.toContain('batches.create')
    expect(source).not.toContain('profiles.add')
  })

  it('очередь не стартует чужой ID и не вызывает браузер', async () => {
    ctx = createTestContext()
    ctx.allowlist.upsert({ id: 'allowed-1', label: 'Разрешённый', enabledForQueue: true })
    const created = ctx.queue.createBatch('Чужая партия', ['foreign-99'])

    await expect(ctx.scheduler.start(created.batch.id)).rejects.toBeInstanceOf(AllowlistViolationError)
    expect(ctx.logs.list({ level: 'BLOCKED_BY_ALLOWLIST' }).some((entry) => entry.profileId === 'foreign-99')).toBe(true)
    expect(ctx.queue.getBatch(created.batch.id)?.status).not.toBe('RUNNING')
  })
})
