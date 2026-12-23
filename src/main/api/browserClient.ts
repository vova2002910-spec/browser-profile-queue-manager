import {
  CLOSE_POLL_INTERVAL_MS,
  CLOSE_WAIT_TIMEOUT_MS,
  HTTP_RETRY_COUNT,
  HTTP_RETRY_DELAY_MS,
  HTTP_TIMEOUT_MS
} from '../../shared/constants'
import type { ApiPingResult, AppSettings } from '../../shared/types'
import type { AllowlistGuard } from './allowlistGuard'

export interface BrowserApi {
  ping(): Promise<ApiPingResult>
  startProfile(profileId: string, batchId?: string | null): Promise<void>
  stopProfile(profileId: string, batchId?: string | null): Promise<void>
  isProfileActive(profileId: string, batchId?: string | null): Promise<boolean>
  waitUntilClosed(profileId: string, batchId?: string | null, timeoutMs?: number): Promise<void>
}

interface AdsPowerResponse<T> {
  code: number
  msg?: string
  data?: T
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export class BrowserClient implements BrowserApi {
  constructor(
    private readonly guard: AllowlistGuard,
    private readonly getSettings: () => AppSettings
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
    this.guard.assertProfileAllowed(profileId, batchId)
    const payload = await this.request('GET', '/api/v1/browser/start', { user_id: profileId })
    if (payload.code !== 0) {
      throw new Error(payload.msg || `Не удалось запустить профиль ${profileId}`)
    }
  }

  async stopProfile(profileId: string, batchId?: string | null): Promise<void> {
    this.guard.assertProfileAllowed(profileId, batchId)
    const payload = await this.request('GET', '/api/v1/browser/stop', { user_id: profileId })
    if (payload.code !== 0) {
      throw new Error(payload.msg || `Не удалось закрыть профиль ${profileId}`)
    }
  }

  async isProfileActive(profileId: string, batchId?: string | null): Promise<boolean> {
    this.guard.assertProfileAllowed(profileId, batchId)
    const payload = await this.request<{ status?: string }>('GET', '/api/v1/browser/active', {
      user_id: profileId
    })
    if (payload.code !== 0) {
      throw new Error(payload.msg || `Не удалось получить статус профиля ${profileId}`)
    }
    return payload.data?.status === 'Active'
  }

  async waitUntilClosed(
    profileId: string,
    batchId?: string | null,
    timeoutMs = CLOSE_WAIT_TIMEOUT_MS
  ): Promise<void> {
    this.guard.assertProfileAllowed(profileId, batchId)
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

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    query?: Record<string, string>
  ): Promise<AdsPowerResponse<T>> {
    const settings = this.getSettings()
    const url = new URL(path, settings.apiBaseUrl.endsWith('/') ? settings.apiBaseUrl : `${settings.apiBaseUrl}/`)
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        url.searchParams.set(key, value)
      }
    }

    let lastError: unknown
    for (let attempt = 1; attempt <= HTTP_RETRY_COUNT; attempt += 1) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS)
      try {
        const headers: Record<string, string> = { Accept: 'application/json' }
        if (settings.apiKey.trim()) {
          headers.Authorization = `Bearer ${settings.apiKey.trim()}`
        }
        const response = await fetch(url, { method, headers, signal: controller.signal })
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

  constructor(private readonly guard: AllowlistGuard) {}

  async ping(): Promise<ApiPingResult> {
    return { ok: true, message: 'Dry-Run: Local API не вызывается' }
  }

  async startProfile(profileId: string, batchId?: string | null): Promise<void> {
    this.guard.assertProfileAllowed(profileId, batchId)
    this.active.add(profileId)
  }

  async stopProfile(profileId: string, batchId?: string | null): Promise<void> {
    this.guard.assertProfileAllowed(profileId, batchId)
    this.active.delete(profileId)
  }

  async isProfileActive(profileId: string, batchId?: string | null): Promise<boolean> {
    this.guard.assertProfileAllowed(profileId, batchId)
    return this.active.has(profileId)
  }

  async waitUntilClosed(
    profileId: string,
    batchId?: string | null,
    _timeoutMs?: number
  ): Promise<void> {
    this.guard.assertProfileAllowed(profileId, batchId)
    if (this.active.has(profileId)) {
      throw new Error(`Dry-Run: профиль ${profileId} всё ещё активен`)
    }
  }

  snapshotActive(): string[] {
    return [...this.active]
  }
}
