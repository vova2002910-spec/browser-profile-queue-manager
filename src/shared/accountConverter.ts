export const CONVERTER_BLOCK_SEPARATOR = '************'

export const CONVERTER_PROXY_TYPES = ['noproxy', 'http', 'https', 'socks5'] as const

export type ConverterProxyType = (typeof CONVERTER_PROXY_TYPES)[number]

export interface ConverterSettings {
  namePrefix: string
  startIndex: number
  platform: string
  tabTemplate: string
  proxyType: ConverterProxyType
  proxy: string
  fakey: string
}

export const DEFAULT_CONVERTER_SETTINGS: ConverterSettings = {
  namePrefix: 'авто',
  startIndex: 1,
  platform: 'facebook.com',
  tabTemplate:
    'https://adsmanager.facebook.com/adsmanager,https://www.facebook.com/profile.php?id={uid}',
  proxyType: 'noproxy',
  proxy: '',
  fakey: ''
}

export interface ConverterLineIssue {
  lineNumber: number
  reason: string
}

export interface ConvertedAccount {
  lineNumber: number
  index: number
  block: string
}

export interface ConverterResult {
  foundCount: number
  invalidCount: number
  validCount: number
  issues: ConverterLineIssue[]
  accounts: ConvertedAccount[]
  output: string
}

interface ParsedFields {
  username: string
  password: string
  cookiesJson: string
  userAgent: string
  uid: string
  extra: string
}

export function normalizeConverterSettings(
  input: Partial<ConverterSettings> | null | undefined
): ConverterSettings {
  const startIndex = Number(input?.startIndex)
  const proxyType = CONVERTER_PROXY_TYPES.includes(input?.proxyType as ConverterProxyType)
    ? (input?.proxyType as ConverterProxyType)
    : DEFAULT_CONVERTER_SETTINGS.proxyType

  return {
    namePrefix: (input?.namePrefix ?? DEFAULT_CONVERTER_SETTINGS.namePrefix).trim() || DEFAULT_CONVERTER_SETTINGS.namePrefix,
    startIndex: Number.isFinite(startIndex) ? Math.trunc(startIndex) : DEFAULT_CONVERTER_SETTINGS.startIndex,
    platform: (input?.platform ?? DEFAULT_CONVERTER_SETTINGS.platform).trim() || DEFAULT_CONVERTER_SETTINGS.platform,
    tabTemplate: (input?.tabTemplate ?? DEFAULT_CONVERTER_SETTINGS.tabTemplate).trim() || DEFAULT_CONVERTER_SETTINGS.tabTemplate,
    proxyType,
    proxy: input?.proxy ?? '',
    fakey: input?.fakey ?? ''
  }
}

export function convertAccountText(
  text: string,
  settingsInput: Partial<ConverterSettings> = DEFAULT_CONVERTER_SETTINGS
): ConverterResult {
  const settings = normalizeConverterSettings(settingsInput)
  const lines = text.split(/\r?\n/)
  const issues: ConverterLineIssue[] = []
  const accounts: ConvertedAccount[] = []

  lines.forEach((rawLine, offset) => {
    const lineNumber = offset + 1
    if (!rawLine.trim()) {
      return
    }

    const parsed = parseAccountLine(rawLine)
    if (!parsed.ok) {
      issues.push({ lineNumber, reason: parsed.reason })
      return
    }

    const index = accounts.length + 1
    accounts.push({
      lineNumber,
      index,
      block: formatAccountBlock(parsed.fields, settings, index)
    })
  })

  return {
    foundCount: issues.length + accounts.length,
    invalidCount: issues.length,
    validCount: accounts.length,
    issues,
    accounts,
    output: accounts.map((item) => `${item.block}\n${CONVERTER_BLOCK_SEPARATOR}`).join('\n')
  }
}

function parseAccountLine(
  rawLine: string
): { ok: true; fields: ParsedFields } | { ok: false; reason: string } {
  const fields = splitAccountFields(rawLine.trim())
  const username = fields[0]?.trim() ?? ''
  const password = fields[1] ?? ''
  const cookiesJson = (fields[2] ?? '').trim()
  const userAgent = fields[3] ?? ''
  const uidRaw = (fields[4] ?? '').trim()
  const extra = fields
    .slice(5)
    .map((item) => item.trim())
    .filter(Boolean)
    .join(' | ')

  if (!username) {
    return { ok: false, reason: 'нехватка полей: нет username' }
  }
  if (fields.length < 3 || !cookiesJson) {
    return { ok: false, reason: 'нехватка полей: нужны username, password и cookies_json' }
  }
  if (!isValidCookieJson(cookiesJson)) {
    return { ok: false, reason: 'невалидный cookie JSON' }
  }

  return {
    ok: true,
    fields: {
      username,
      password,
      cookiesJson,
      userAgent,
      uid: uidRaw || username,
      extra
    }
  }
}

function splitAccountFields(line: string): string[] {
  const fields: string[] = []
  let index = 0

  const readUntilPipe = (): string => {
    const start = index
    while (index < line.length && line[index] !== '|') {
      index += 1
    }
    const value = line.slice(start, index)
    if (line[index] === '|') {
      index += 1
    }
    return value
  }

  fields.push(readUntilPipe())
  if (index >= line.length && !line.includes('|')) {
    return fields
  }
  fields.push(readUntilPipe())

  const rest = line.slice(index)
  const json = extractLeadingJson(rest)
  if (json) {
    fields.push(json.value)
    let tail = rest.slice(json.length)
    if (tail.startsWith('|')) {
      tail = tail.slice(1)
    }
    if (tail.length > 0 || rest.endsWith('|')) {
      fields.push(...tail.split('|'))
    }
    return fields
  }

  if (index < line.length || line.endsWith('|')) {
    fields.push(...line.slice(index).split('|'))
  }
  return fields
}

function extractLeadingJson(text: string): { value: string; length: number } | null {
  const startChar = text[0]
  if (startChar !== '{' && startChar !== '[') {
    return null
  }

  let depth = 0
  let inString = false
  let escaped = false

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (char === '\\') {
        escaped = true
      } else if (char === '"') {
        inString = false
      }
      continue
    }
    if (char === '"') {
      inString = true
      continue
    }
    if (char === '{' || char === '[') {
      depth += 1
      continue
    }
    if (char === '}' || char === ']') {
      depth -= 1
      if (depth === 0) {
        return { value: text.slice(0, i + 1), length: i + 1 }
      }
    }
  }

  return { value: text, length: text.length }
}

function isValidCookieJson(value: string): boolean {
  try {
    const parsed = JSON.parse(value) as unknown
    return parsed !== null && typeof parsed === 'object'
  } catch {
    return false
  }
}

function formatAccountBlock(fields: ParsedFields, settings: ConverterSettings, index: number): string {
  const profileNumber = settings.startIndex + index - 1
  const tabs = settings.tabTemplate.replaceAll('{uid}', fields.uid)
  const remarkBase = `UID: ${fields.uid} | Profile: https://www.facebook.com/profile.php?id=${fields.uid}`
  const remark = fields.extra ? `${remarkBase} | ${fields.extra}` : remarkBase

  return [
    `name=${settings.namePrefix} ${profileNumber}`,
    `remark=${remark}`,
    `tab=${tabs}`,
    `platform=${settings.platform}`,
    `username=${fields.username}`,
    `password=${fields.password}`,
    `fakey=${settings.fakey}`,
    `cookie=${fields.cookiesJson}`,
    `proxytype=${settings.proxyType}`,
    'ipchecker=',
    `proxy=${settings.proxy}`,
    'proxyurl=',
    'ip=',
    'countrycode=',
    'regioncode=',
    'citycode=',
    'proxyid=',
    `ua=${fields.userAgent}`,
    'resolution='
  ].join('\n')
}
