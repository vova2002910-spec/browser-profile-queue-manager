import type { AllowlistGuard } from './allowlistGuard'

export interface PuppeteerSocket {
  close: () => void
}

export type PuppeteerSocketFactory = (url: string) => Promise<PuppeteerSocket>

export function isPuppeteerWsUrl(wsUrl: string): boolean {
  const trimmed = wsUrl.trim()
  return trimmed.startsWith('ws://') || trimmed.startsWith('wss://')
}

export async function defaultOpenPuppeteerSocket(url: string): Promise<PuppeteerSocket> {
  const socket = new WebSocket(url)
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('Таймаут подключения к ws.puppeteer'))
    }, 10_000)
    socket.addEventListener('open', () => {
      clearTimeout(timer)
      resolve()
    })
    socket.addEventListener('error', () => {
      clearTimeout(timer)
      reject(new Error('Не удалось открыть WebSocket ws.puppeteer'))
    })
  })
  return {
    close: () => {
      socket.close()
    }
  }
}

export async function connectGuardedPuppeteerSocket(
  guard: AllowlistGuard,
  userId: string,
  wsUrl: string,
  batchId: string | null | undefined,
  openSocket: PuppeteerSocketFactory
): Promise<PuppeteerSocket> {
  guard.allowlistGuard(userId, batchId)
  if (!isPuppeteerWsUrl(wsUrl)) {
    throw new Error('Подключение разрешено только к ws.puppeteer')
  }
  return openSocket(wsUrl)
}
