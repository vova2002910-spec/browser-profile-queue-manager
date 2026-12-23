import { Socket } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { SocksClient } from 'socks'
import { IP_ECHO_URL, PROXY_CHECK_TIMEOUT_MS } from '../../shared/constants'
import type { AllowedProfile, ProxyCheckResult, ProxyType } from '../../shared/types'

interface EchoTarget {
  host: string
  port: number
  path: string
  tls: boolean
}

function parseEchoUrl(url: string): EchoTarget {
  const parsed = new URL(url)
  return {
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80,
    path: `${parsed.pathname}${parsed.search}`,
    tls: parsed.protocol === 'https:'
  }
}

function readHttpBody(raw: string): string {
  const split = raw.indexOf('\r\n\r\n')
  return split >= 0 ? raw.slice(split + 4) : raw
}

function extractIp(body: string): string | null {
  try {
    const json = JSON.parse(body) as { ip?: string }
    if (json.ip) {
      return json.ip
    }
  } catch {
    const match = body.trim().match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/)
    if (match) {
      return match[0]
    }
  }
  return null
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label}: таймаут ${ms} мс`)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

function connectTcp(host: string, port: number, timeoutMs: number): Promise<Socket> {
  return withTimeout(
    new Promise<Socket>((resolve, reject) => {
      const socket = new Socket()
      socket.once('error', reject)
      socket.connect(port, host, () => {
        socket.removeListener('error', reject)
        resolve(socket)
      })
    }),
    timeoutMs,
    `TCP ${host}:${port}`
  )
}

async function readAll(socket: Socket, timeoutMs: number): Promise<string> {
  return withTimeout(
    new Promise<string>((resolve, reject) => {
      const chunks: Buffer[] = []
      socket.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
      socket.once('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      socket.once('error', reject)
      socket.once('close', () => resolve(Buffer.concat(chunks).toString('utf8')))
    }),
    timeoutMs,
    'Чтение ответа'
  )
}

function httpGetOverSocket(socket: Socket, target: EchoTarget): Promise<string> {
  const request =
    `GET ${target.tls ? target.path : `http://${target.host}${target.path}`} HTTP/1.1\r\n` +
    `Host: ${target.host}\r\n` +
    'Connection: close\r\n' +
    'Accept: application/json\r\n\r\n'
  socket.write(request)
  return readAll(socket, PROXY_CHECK_TIMEOUT_MS)
}

async function fetchDirect(): Promise<{ ip: string | null }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROXY_CHECK_TIMEOUT_MS)
  try {
    const response = await fetch(IP_ECHO_URL, { signal: controller.signal })
    const body = await response.text()
    return { ip: extractIp(body) }
  } finally {
    clearTimeout(timer)
  }
}

async function fetchViaHttpProxy(profile: AllowedProfile, target: EchoTarget): Promise<string> {
  if (!profile.proxyHost || !profile.proxyPort) {
    throw new Error('Не заданы host/port прокси')
  }
  const socket = await connectTcp(profile.proxyHost, profile.proxyPort, PROXY_CHECK_TIMEOUT_MS)
  try {
    if (target.tls) {
      const auth =
        profile.proxyUser && profile.proxyPass
          ? `Proxy-Authorization: Basic ${Buffer.from(`${profile.proxyUser}:${profile.proxyPass}`).toString('base64')}\r\n`
          : ''
      socket.write(
        `CONNECT ${target.host}:${target.port} HTTP/1.1\r\nHost: ${target.host}:${target.port}\r\n${auth}\r\n`
      )
      const header = await withTimeout(
        new Promise<string>((resolve, reject) => {
          let buffer = ''
          const onData = (chunk: Buffer): void => {
            buffer += chunk.toString('utf8')
            if (buffer.includes('\r\n\r\n')) {
              socket.off('data', onData)
              resolve(buffer)
            }
          }
          socket.on('data', onData)
          socket.once('error', reject)
        }),
        PROXY_CHECK_TIMEOUT_MS,
        'CONNECT'
      )
      if (!header.startsWith('HTTP/1.1 200') && !header.startsWith('HTTP/1.0 200')) {
        throw new Error(`HTTP-прокси отклонил CONNECT: ${header.split('\r\n')[0]}`)
      }
      const tlsSocket = tlsConnect({ socket, servername: target.host })
      await withTimeout(
        new Promise<void>((resolve, reject) => {
          tlsSocket.once('secureConnect', () => resolve())
          tlsSocket.once('error', reject)
        }),
        PROXY_CHECK_TIMEOUT_MS,
        'TLS'
      )
      tlsSocket.write(
        `GET ${target.path} HTTP/1.1\r\nHost: ${target.host}\r\nConnection: close\r\nAccept: application/json\r\n\r\n`
      )
      const raw = await readAll(tlsSocket, PROXY_CHECK_TIMEOUT_MS)
      tlsSocket.end()
      return raw
    }

    const auth =
      profile.proxyUser && profile.proxyPass
        ? `Proxy-Authorization: Basic ${Buffer.from(`${profile.proxyUser}:${profile.proxyPass}`).toString('base64')}\r\n`
        : ''
    socket.write(
      `GET http://${target.host}${target.path} HTTP/1.1\r\nHost: ${target.host}\r\n${auth}Connection: close\r\nAccept: application/json\r\n\r\n`
    )
    return await readAll(socket, PROXY_CHECK_TIMEOUT_MS)
  } finally {
    socket.destroy()
  }
}

async function fetchViaSocks(profile: AllowedProfile, target: EchoTarget): Promise<string> {
  if (!profile.proxyHost || !profile.proxyPort) {
    throw new Error('Не заданы host/port прокси')
  }
  const info = await withTimeout(
    SocksClient.createConnection({
      proxy: {
        host: profile.proxyHost,
        port: profile.proxyPort,
        type: 5,
        userId: profile.proxyUser ?? undefined,
        password: profile.proxyPass ?? undefined
      },
      command: 'connect',
      destination: { host: target.host, port: target.port },
      timeout: PROXY_CHECK_TIMEOUT_MS
    }),
    PROXY_CHECK_TIMEOUT_MS,
    'SOCKS5'
  )

  const socket = info.socket
  try {
    if (target.tls) {
      const tlsSocket = tlsConnect({ socket, servername: target.host })
      await withTimeout(
        new Promise<void>((resolve, reject) => {
          tlsSocket.once('secureConnect', () => resolve())
          tlsSocket.once('error', reject)
        }),
        PROXY_CHECK_TIMEOUT_MS,
        'TLS'
      )
      tlsSocket.write(
        `GET ${target.path} HTTP/1.1\r\nHost: ${target.host}\r\nConnection: close\r\nAccept: application/json\r\n\r\n`
      )
      const raw = await readAll(tlsSocket, PROXY_CHECK_TIMEOUT_MS)
      tlsSocket.end()
      return raw
    }
    return await httpGetOverSocket(socket, target)
  } finally {
    socket.destroy()
  }
}

export class ProxyChecker {
  async check(profile: AllowedProfile): Promise<ProxyCheckResult> {
    const started = Date.now()
    try {
      const hasProxy = Boolean(profile.proxyHost && profile.proxyPort && profile.proxyType)
      if (!hasProxy) {
        const direct = await fetchDirect()
        const latencyMs = Date.now() - started
        if (!direct.ip) {
          return {
            profileId: profile.id,
            ok: false,
            ip: null,
            latencyMs,
            error: 'Не удалось определить внешний IP без прокси'
          }
        }
        return { profileId: profile.id, ok: true, ip: direct.ip, latencyMs, error: null }
      }

      const target = parseEchoUrl(IP_ECHO_URL)
      const proxyType = profile.proxyType as ProxyType
      const raw =
        proxyType === 'socks5'
          ? await fetchViaSocks(profile, target)
          : await fetchViaHttpProxy(profile, target)
      const ip = extractIp(readHttpBody(raw))
      const latencyMs = Date.now() - started
      if (!ip) {
        return {
          profileId: profile.id,
          ok: false,
          ip: null,
          latencyMs,
          error: 'Прокси ответил, но внешний IP не распознан'
        }
      }
      return { profileId: profile.id, ok: true, ip, latencyMs, error: null }
    } catch (error) {
      return {
        profileId: profile.id,
        ok: false,
        ip: null,
        latencyMs: Date.now() - started,
        error: error instanceof Error ? error.message : 'Проверка прокси не удалась'
      }
    }
  }
}
