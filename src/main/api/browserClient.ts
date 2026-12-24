import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import puppeteer, { type Browser, type Page } from 'puppeteer-core'
import {
  CLOSE_POLL_INTERVAL_MS,
  CLOSE_WAIT_TIMEOUT_MS,
  HTTP_RETRY_COUNT,
  HTTP_RETRY_DELAY_MS,
  HTTP_TIMEOUT_MS
} from '../../shared/constants'
import { assertHttpUrl } from '../../shared/scenario'
import type {
  ApiPingResult,
  AppSettings,
  ClickStepOptions,
  PageInspectResult,
  ProxyType
} from '../../shared/types'
import type { AllowlistGuard } from './allowlistGuard'
import {
  connectGuardedPuppeteerSocket,
  defaultOpenPuppeteerSocket,
  type PuppeteerSocket,
  type PuppeteerSocketFactory
} from './puppeteerSocket'

export interface ProfileMetadata {
  profileId: string
  name: string | null
  status: string | null
  ip: string | null
  proxyHost: string | null
  proxyPort: number | null
  proxyType: ProxyType | null
  proxyUser: string | null
  proxyPass: string | null
}

export interface BrowserApi {
  ping(): Promise<ApiPingResult>
  startProfile(profileId: string, batchId?: string | null): Promise<void>
  stopProfile(profileId: string, batchId?: string | null): Promise<void>
  isProfileActive(profileId: string, batchId?: string | null): Promise<boolean>
  waitUntilClosed(profileId: string, batchId?: string | null, timeoutMs?: number): Promise<void>
  connectPuppeteer(profileId: string, batchId?: string | null, wsUrl?: string): Promise<void>
  disconnectPuppeteer(profileId: string, batchId?: string | null): Promise<void>
  gotoUrl(profileId: string, url: string, batchId?: string | null): Promise<void>
  waitForSelector(
    profileId: string,
    selector: string,
    timeoutMs: number,
    batchId?: string | null,
    scrollIntoView?: boolean
  ): Promise<void>
  clickSelector(
    profileId: string,
    selector: string,
    options: ClickStepOptions,
    batchId?: string | null
  ): Promise<void>
  inspectPage(profileId: string, selectors: string[], batchId?: string | null): Promise<PageInspectResult>
  captureScreenshot(profileId: string, filePath: string, batchId?: string | null): Promise<void>
}

interface AdsPowerResponse<T> {
  code: number
  msg?: string
  data?: T
}

interface StartBrowserData {
  ws?: {
    puppeteer?: string
    selenium?: string
  }
}

interface LiveSession {
  browser: Browser
  page: Page
}

interface DryPageState {
  url: string
  title: string
  text: string
  selectors: Set<string>
}

const DRY_RUN_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isListEndpoint(path: string): boolean {
  const normalized = path.split('?')[0]?.replace(/\/+$/, '') ?? path
  return normalized.endsWith('/list') || normalized.includes('/user/list') || normalized.includes('/browser-profile/list')
}

function writeScreenshotFile(filePath: string, data: Buffer): void {
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, data)
}

export class BrowserClient implements BrowserApi {
  private readonly puppeteerWs = new Map<string, string>()
  private readonly openSockets = new Map<string, PuppeteerSocket>()
  private readonly sessions = new Map<string, LiveSession>()
  private readonly socketFactoryProvided: boolean

  constructor(
    private readonly guard: AllowlistGuard,
    private readonly getSettings: () => AppSettings,
    private readonly openSocket: PuppeteerSocketFactory = defaultOpenPuppeteerSocket
  ) {
    this.socketFactoryProvided = openSocket !== defaultOpenPuppeteerSocket
  }

  async ping(): Promise<ApiPingResult> {
    try {
      const payload = await this.request<{ status?: string }>('GET', '/status')
      if (payload.code === 0) {
        return { ok: true, message: payload.msg || 'Local API доступен' }
      }
      return { ok: false, message: payload.msg || 'Local API вернул ошибку' }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'Local API недоступен' }
    }
  }

  async startProfile(profileId: string, batchId?: string | null): Promise<void> {
    this.guard.allowlistGuard(profileId, batchId)
    const payload = await this.request<StartBrowserData>('GET', '/api/v1/browser/start', {
      userId: profileId,
      batchId,
      query: { user_id: profileId }
    })
    if (payload.code !== 0) {
      throw new Error(payload.msg || `Не удалось запустить профиль ${profileId}`)
    }
    const wsUrl = payload.data?.ws?.puppeteer?.trim()
    if (wsUrl) {
      this.puppeteerWs.set(profileId, wsUrl)
    }
  }

  async stopProfile(profileId: string, batchId?: string | null): Promise<void> {
    this.guard.allowlistGuard(profileId, batchId)
    await this.disconnectPuppeteer(profileId, batchId)
    const payload = await this.request('GET', '/api/v1/browser/stop', {
      userId: profileId,
      batchId,
      query: { user_id: profileId }
    })
    if (payload.code !== 0) {
      throw new Error(payload.msg || `Не удалось закрыть профиль ${profileId}`)
    }
  }

  async isProfileActive(profileId: string, batchId?: string | null): Promise<boolean> {
    this.guard.allowlistGuard(profileId, batchId)
    const payload = await this.request<{ status?: string }>('GET', '/api/v1/browser/active', {
      userId: profileId,
      batchId,
      query: { user_id: profileId }
    })
    if (payload.code !== 0) {
      throw new Error(payload.msg || `Не удалось получить статус профиля ${profileId}`)
    }
    return payload.data?.status === 'Active'
  }

  async probe(): Promise<ApiPingResult> {
    return this.ping()
  }

  async queryProfileMetadata(profileId: string): Promise<ProfileMetadata> {
    this.guard.allowlistGuard(profileId)
    const active = await this.isProfileActive(profileId)
    return {
      profileId,
      name: null,
      status: active ? 'Active' : 'Inactive',
      ip: null,
      proxyHost: null,
      proxyPort: null,
      proxyType: null,
      proxyUser: null,
      proxyPass: null
    }
  }

  async connectPuppeteer(profileId: string, batchId?: string | null, wsUrl?: string): Promise<void> {
    this.guard.allowlistGuard(profileId, batchId)
    const resolved = (wsUrl ?? this.puppeteerWs.get(profileId) ?? '').trim()
    if (!resolved) {
      return
    }
    await this.disconnectPuppeteer(profileId, batchId)
    this.guard.allowlistGuard(profileId, batchId)
    if (this.socketFactoryProvided) {
      const socket = await connectGuardedPuppeteerSocket(
        this.guard,
        profileId,
        resolved,
        batchId,
        this.openSocket
      )
      this.openSockets.set(profileId, socket)
      return
    }
    if (!resolved.startsWith('ws://') && !resolved.startsWith('wss://')) {
      throw new Error('Подключение разрешено только к ws.puppeteer')
    }
    const browser = await puppeteer.connect({
      browserWSEndpoint: resolved,
      defaultViewport: null
    })
    const pages = await browser.pages()
    const page = pages[0] ?? (await browser.newPage())
    this.sessions.set(profileId, { browser, page })
  }

  async disconnectPuppeteer(profileId: string, batchId?: string | null): Promise<void> {
    this.guard.allowlistGuard(profileId, batchId)
    const socket = this.openSockets.get(profileId)
    if (socket) {
      socket.close()
      this.openSockets.delete(profileId)
    }
    const session = this.sessions.get(profileId)
    if (session) {
      session.browser.disconnect()
      this.sessions.delete(profileId)
    }
    this.puppeteerWs.delete(profileId)
  }

  async gotoUrl(profileId: string, url: string, batchId?: string | null): Promise<void> {
    const page = this.requirePage(profileId, batchId)
    assertHttpUrl(url)
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 })
  }

  async waitForSelector(
    profileId: string,
    selector: string,
    timeoutMs: number,
    batchId?: string | null,
    scrollIntoView = false
  ): Promise<void> {
    const page = this.requirePage(profileId, batchId)
    const handle = await page.waitForSelector(selector, { timeout: timeoutMs })
    if (scrollIntoView && handle) {
      await handle.evaluate((element) => {
        element.scrollIntoView({ block: 'center', inline: 'nearest' })
      })
    }
  }

  async clickSelector(
    profileId: string,
    selector: string,
    options: ClickStepOptions,
    batchId?: string | null
  ): Promise<void> {
    const page = this.requirePage(profileId, batchId)
    const handle = await page.waitForSelector(selector, { timeout: options.timeoutMs })
    if (!handle) {
      throw new Error(`Элемент ${selector} не найден`)
    }
    if (options.scrollIntoView) {
      await handle.evaluate((element) => {
        element.scrollIntoView({ block: 'center', inline: 'nearest' })
      })
    }
    if (options.force) {
      await handle.evaluate((element) => {
        if (element instanceof HTMLElement) {
          element.click()
        }
      })
      return
    }
    await handle.click()
  }

  async inspectPage(
    profileId: string,
    selectors: string[],
    batchId?: string | null
  ): Promise<PageInspectResult> {
    const page = this.requirePage(profileId, batchId)
    const matchedSelectors: string[] = []
    for (const selector of selectors) {
      try {
        if (await page.$(selector)) {
          matchedSelectors.push(selector)
        }
      } catch {
        // Некорректный селектор не должен ронять очередь: шаг checkSession его пропускает.
      }
    }
    return {
      url: page.url(),
      title: await page.title(),
      text: await page.evaluate(() => document.body?.innerText ?? ''),
      matchedSelectors
    }
  }

  async captureScreenshot(profileId: string, filePath: string, batchId?: string | null): Promise<void> {
    const page = this.requirePage(profileId, batchId)
    mkdirSync(dirname(filePath), { recursive: true })
    await page.screenshot({ path: filePath, fullPage: true })
  }

  async waitUntilClosed(
    profileId: string,
    batchId?: string | null,
    timeoutMs = CLOSE_WAIT_TIMEOUT_MS
  ): Promise<void> {
    this.guard.allowlistGuard(profileId, batchId)
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const active = await this.isProfileActive(profileId, batchId)
      if (!active) {
        return
      }
      await sleep(CLOSE_POLL_INTERVAL_MS)
    }
    throw new Error(`Профиль ${profileId} не закрылся за ${timeoutMs} мс`)
  }

  private requirePage(profileId: string, batchId?: string | null): Page {
    this.guard.allowlistGuard(profileId, batchId)
    const session = this.sessions.get(profileId)
    if (!session) {
      throw new Error(`Нет активного подключения ws.puppeteer для профиля ${profileId}`)
    }
    return session.page
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    options?: {
      userId?: string
      batchId?: string | null
      query?: Record<string, string>
      body?: Record<string, unknown>
    }
  ): Promise<AdsPowerResponse<T>> {
    if (isListEndpoint(path)) {
      throw new Error('Списочные эндпоинты Local API запрещены')
    }

    if (path !== '/status') {
      if (!options?.userId) {
        throw new Error('Запрос Local API без user_id запрещён')
      }
      this.guard.allowlistGuard(options.userId, options.batchId)
    }

    const settings = this.getSettings()
    const url = new URL(path, settings.apiBaseUrl.endsWith('/') ? settings.apiBaseUrl : `${settings.apiBaseUrl}/`)
    if (options?.query) {
      for (const [key, value] of Object.entries(options.query)) {
        url.searchParams.set(key, value)
      }
    }

    let lastError: unknown
    for (let attempt = 1; attempt <= HTTP_RETRY_COUNT; attempt += 1) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS)
      try {
        const headers: Record<string, string> = { Accept: 'application/json' }
        if (options?.body) {
          headers['Content-Type'] = 'application/json'
        }
        if (settings.apiKey.trim()) {
          headers.Authorization = `Bearer ${settings.apiKey.trim()}`
        }
        const response = await fetch(url, {
          method,
          headers,
          body: options?.body ? JSON.stringify(options.body) : undefined,
          signal: controller.signal
        })
        if (!response.ok) {
          throw new Error(`HTTP ${response.status} от Local API`)
        }
        return (await response.json()) as AdsPowerResponse<T>
      } catch (error) {
        lastError = error
        if (attempt < HTTP_RETRY_COUNT) {
          await sleep(HTTP_RETRY_DELAY_MS * attempt)
        }
      } finally {
        clearTimeout(timer)
      }
    }

    throw lastError instanceof Error ? lastError : new Error('Запрос к Local API не удался')
  }
}

export class DryRunBrowserClient implements BrowserApi {
  private readonly active = new Set<string>()
  private readonly pages = new Map<string, DryPageState>()
  readonly puppeteerConnects: string[] = []
  readonly gotoCalls: Array<{ profileId: string; url: string }> = []
  pageFactory: ((profileId: string, url: string) => Partial<DryPageState> | void) | null = null

  constructor(
    private readonly guard: AllowlistGuard,
    private readonly openSocket?: PuppeteerSocketFactory
  ) {}

  async ping(): Promise<ApiPingResult> {
    return { ok: true, message: 'Dry-Run: Local API не вызывается' }
  }

  async startProfile(profileId: string, batchId?: string | null): Promise<void> {
    this.guard.allowlistGuard(profileId, batchId)
    this.active.add(profileId)
    this.pages.set(profileId, {
      url: 'about:blank',
      title: 'Dry-Run',
      text: 'Dry-Run session',
      selectors: new Set(['[role="main"]', 'body'])
    })
  }

  async stopProfile(profileId: string, batchId?: string | null): Promise<void> {
    this.guard.allowlistGuard(profileId, batchId)
    this.active.delete(profileId)
    this.pages.delete(profileId)
  }

  async isProfileActive(profileId: string, batchId?: string | null): Promise<boolean> {
    this.guard.allowlistGuard(profileId, batchId)
    return this.active.has(profileId)
  }

  async connectPuppeteer(profileId: string, batchId?: string | null, wsUrl?: string): Promise<void> {
    this.guard.allowlistGuard(profileId, batchId)
    if (this.openSocket && wsUrl) {
      await connectGuardedPuppeteerSocket(this.guard, profileId, wsUrl, batchId, this.openSocket)
    }
    this.puppeteerConnects.push(profileId)
  }

  async disconnectPuppeteer(profileId: string, batchId?: string | null): Promise<void> {
    this.guard.allowlistGuard(profileId, batchId)
  }

  async gotoUrl(profileId: string, url: string, batchId?: string | null): Promise<void> {
    this.guard.allowlistGuard(profileId, batchId)
    assertHttpUrl(url)
    this.gotoCalls.push({ profileId, url })
    const current = this.requireDryPage(profileId)
    const overlay = this.pageFactory?.(profileId, url) ?? {}
    this.pages.set(profileId, {
      url: overlay.url ?? url,
      title: overlay.title ?? current.title,
      text: overlay.text ?? current.text,
      selectors: overlay.selectors ?? current.selectors
    })
  }

  async waitForSelector(
    profileId: string,
    selector: string,
    _timeoutMs: number,
    batchId?: string | null,
    _scrollIntoView?: boolean
  ): Promise<void> {
    this.guard.allowlistGuard(profileId, batchId)
    const page = this.requireDryPage(profileId)
    if (!page.selectors.has(selector) && selector !== 'body') {
      page.selectors.add(selector)
    }
  }

  async clickSelector(
    profileId: string,
    selector: string,
    options: ClickStepOptions,
    batchId?: string | null
  ): Promise<void> {
    await this.waitForSelector(profileId, selector, options.timeoutMs, batchId, options.scrollIntoView)
  }

  async inspectPage(
    profileId: string,
    selectors: string[],
    batchId?: string | null
  ): Promise<PageInspectResult> {
    this.guard.allowlistGuard(profileId, batchId)
    const page = this.requireDryPage(profileId)
    return {
      url: page.url,
      title: page.title,
      text: page.text,
      matchedSelectors: selectors.filter((selector) => page.selectors.has(selector))
    }
  }

  async captureScreenshot(profileId: string, filePath: string, batchId?: string | null): Promise<void> {
    this.guard.allowlistGuard(profileId, batchId)
    writeScreenshotFile(filePath, DRY_RUN_PNG)
  }

  async waitUntilClosed(
    profileId: string,
    batchId?: string | null,
    _timeoutMs?: number
  ): Promise<void> {
    this.guard.allowlistGuard(profileId, batchId)
    if (this.active.has(profileId)) {
      throw new Error(`Dry-Run: профиль ${profileId} всё ещё активен`)
    }
  }

  snapshotActive(): string[] {
    return [...this.active]
  }

  setDryPage(profileId: string, state: Partial<DryPageState> & { selectors?: Iterable<string> }): void {
    const current = this.pages.get(profileId) ?? {
      url: 'about:blank',
      title: '',
      text: '',
      selectors: new Set<string>()
    }
    this.pages.set(profileId, {
      url: state.url ?? current.url,
      title: state.title ?? current.title,
      text: state.text ?? current.text,
      selectors: state.selectors ? new Set(state.selectors) : current.selectors
    })
  }

  private requireDryPage(profileId: string): DryPageState {
    const page = this.pages.get(profileId)
    if (!page) {
      throw new Error(`Dry-Run: страница профиля ${profileId} не открыта`)
    }
    return page
  }
}
