import {
  CLOSE_POLL_INTERVAL_MS,
  CLOSE_WAIT_TIMEOUT_MS,
  HTTP_RETRY_COUNT,
  HTTP_RETRY_DELAY_MS,
  HTTP_TIMEOUT_MS
} from '../../shared/constants'
import type { ApiPingResult, AppSettings, ProxyType } from '../../shared/types'
import type { AllowlistGuard } from './allowlistGuard'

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

  async probe(): Promise<ApiPingResult> {
    return this.ping()
  }

  async queryProfileMetadata(profileId: string): Promise<ProfileMetadata> {
    this.guard.assertProfileAllowed(profileId)

    let name: string | null = null
    let ip: string | null = null
    let proxyHost: string | null = null
    let proxyPort: number | null = null
    let proxyType: ProxyType | null = null
    let proxyUser: string | null = null
    let proxyPass: string | null = null

    let found = false
    try {
      const v2 = await this.request<{
        list?: Array<{
          profile_id?: string
          name?: string
          ip?: string
          user_proxy_config?: {
            proxy_type?: string
            proxy_host?: string
            proxy_port?: string | number
            proxy_user?: string
            proxy_password?: string
          }
        }>
      }>('POST', '/api/v2/browser-profile/list', undefined, {
        profile_id: [profileId],
        page: 1,
        limit: 1
      })
      const row = v2.data?.list?.find((item) => item.profile_id === profileId)
      if (v2.code === 0 && row) {
        found = true
        name = row.name?.trim() || null
        ip = row.ip?.trim() || null
        const proxy = row.user_proxy_config
        if (proxy?.proxy_host) {
          proxyHost = proxy.proxy_host
          proxyPort = proxy.proxy_port ? Number(proxy.proxy_port) : null
          proxyType = normalizeProxyType(proxy.proxy_type)
          proxyUser = proxy.proxy_user ?? null
          proxyPass = proxy.proxy_password ?? null
        }
      }
    } catch {
      found = false
    }

    if (!found) {
      const v1 = await this.request<{
        list?: Array<{ user_id?: string; name?: string; ip?: string }>
      }>('GET', '/api/v1/user/list', { user_id: profileId, page: '1', page_size: '1' })
      const row = v1.data?.list?.find((item) => item.user_id === profileId)
      if (v1.code !== 0 || !row) {
        throw new Error(v1.msg || `Профиль ${profileId} не найден в Local API`)
      }
      name = row.name?.trim() || null
      ip = row.ip?.trim() || null
    }

    const active = await this.isProfileActive(profileId)
    return {
      profileId,
      name,
      status: active ? 'Active' : 'Inactive',
      ip,
      proxyHost,
      proxyPort,
      proxyType,
      proxyUser,
      proxyPass
    }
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
    query?: Record<string, string>,
    body?: Record<string, unknown>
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
        if (body) {
          headers['Content-Type'] = 'application/json'
        }
        if (settings.apiKey.trim()) {
          headers.Authorization = `Bearer ${settings.apiKey.trim()}`
        }
        const response = await fetch(url, {
          method,
          headers,
          body: body ? JSON.stringify(body) : undefined,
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

function normalizeProxyType(value: string | undefined): ProxyType | null {
  if (value === 'http' || value === 'https' || value === 'socks5') {
    return value
  }
  return null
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
