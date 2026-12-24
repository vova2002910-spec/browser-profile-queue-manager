import {
  CLOSE_POLL_INTERVAL_MS,
  CLOSE_WAIT_TIMEOUT_MS,
  HTTP_RETRY_COUNT,
  HTTP_RETRY_DELAY_MS,
  HTTP_TIMEOUT_MS
} from '../../shared/constants'
import type { ApiPingResult, AppSettings, ProxyType } from '../../shared/types'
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isListEndpoint(path: string): boolean {
  const normalized = path.split('?')[0]?.replace(/\/+$/, '') ?? path
  return normalized.endsWith('/list') || normalized.includes('/user/list') || normalized.includes('/browser-profile/list')
}

export class BrowserClient implements BrowserApi {
  private readonly puppeteerWs = new Map<string, string>()
  private readonly openSockets = new Map<string, PuppeteerSocket>()

  constructor(
    private readonly guard: AllowlistGuard,
    private readonly getSettings: () => AppSettings,
    private readonly openSocket: PuppeteerSocketFactory = defaultOpenPuppeteerSocket
  ) {}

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
    this.closePuppeteerSocket(profileId)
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
    this.closePuppeteerSocket(profileId)
    const socket = await connectGuardedPuppeteerSocket(
      this.guard,
      profileId,
      resolved,
      batchId,
      this.openSocket
    )
    this.openSockets.set(profileId, socket)
    socket.close()
    this.openSockets.delete(profileId)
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

  private closePuppeteerSocket(profileId: string): void {
    const socket = this.openSockets.get(profileId)
    if (socket) {
      socket.close()
      this.openSockets.delete(profileId)
    }
    this.puppeteerWs.delete(profileId)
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
  readonly puppeteerConnects: string[] = []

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
  }

  async stopProfile(profileId: string, batchId?: string | null): Promise<void> {
    this.guard.allowlistGuard(profileId, batchId)
    this.active.delete(profileId)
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
}
