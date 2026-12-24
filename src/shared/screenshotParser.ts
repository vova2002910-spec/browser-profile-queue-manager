import { DEFAULT_SCREENSHOT_ID_REGEX } from './constants'

export interface ScreenshotCandidate {
  id: string
  label: string | null
  sourceLine: string
}

const NOISE = new Set([
  'profile',
  'profiles',
  'adspower',
  'browser',
  'status',
  'proxy',
  'group',
  'name',
  'id',
  'open',
  'close',
  'active',
  'inactive'
])

export function compileScreenshotIdRegex(pattern = DEFAULT_SCREENSHOT_ID_REGEX): RegExp {
  const trimmed = pattern.trim() || DEFAULT_SCREENSHOT_ID_REGEX
  return new RegExp(trimmed, 'g')
}

function cleanLabel(value: string): string | null {
  const label = value.replace(/[|•·]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (label.length < 2) {
    return null
  }
  if (NOISE.has(label.toLowerCase())) {
    return null
  }
  return label.slice(0, 128)
}

function extractIds(text: string, regex: RegExp): string[] {
  const ids: string[] = []
  const local = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`)
  for (const match of text.matchAll(local)) {
    const id = (match[1] || match[0] || '').trim()
    if (id) {
      ids.push(id)
    }
  }
  return ids
}

export function parseScreenshotText(
  text: string,
  pattern = DEFAULT_SCREENSHOT_ID_REGEX
): ScreenshotCandidate[] {
  const regex = compileScreenshotIdRegex(pattern)
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  const found: ScreenshotCandidate[] = []
  const seen = new Set<string>()

  const push = (id: string, label: string | null, sourceLine: string): void => {
    if (seen.has(id)) {
      return
    }
    seen.add(id)
    found.push({ id, label, sourceLine })
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const ids = extractIds(line, regex)
    if (ids.length === 0) {
      continue
    }

    let remainder = line
    for (const id of ids) {
      remainder = remainder.replace(id, ' ')
    }
    let label = cleanLabel(remainder)
    if (!label && index > 0) {
      const previous = lines[index - 1] ?? ''
      if (extractIds(previous, regex).length === 0) {
        label = cleanLabel(previous)
      }
    }

    for (const id of ids) {
      push(id, label, line)
    }
  }

  if (found.length === 0) {
    for (const id of extractIds(text.replace(/\s+/g, ' '), regex)) {
      push(id, null, text)
    }
  }

  return found
}

export function applyCandidateEdits(
  candidates: Array<{ id: string; label: string | null; selected: boolean }>
): Array<{ id: string; label?: string }> {
  return candidates
    .filter((item) => item.selected)
    .map((item) => ({
      id: item.id.trim(),
      label: item.label?.trim() || undefined
    }))
    .filter((item) => item.id.length > 0)
}
