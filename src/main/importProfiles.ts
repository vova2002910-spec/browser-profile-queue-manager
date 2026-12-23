import { profileIdSchema, profileUpsertSchema } from '../shared/schemas'
import type { ProfileUpsertInput } from '../shared/types'

function splitLoose(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter(Boolean)
}

export function parseProfileImport(text: string): ProfileUpsertInput[] {
  const trimmed = text.trim()
  if (!trimmed) {
    return []
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed) as unknown
    const rows = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' && parsed !== null && 'profiles' in parsed
        ? (parsed as { profiles: unknown }).profiles
        : null
    if (!Array.isArray(rows)) {
      throw new Error('JSON должен содержать массив профилей или поле profiles')
    }
    return rows.map((row, index) => {
      if (typeof row === 'string') {
        return { id: profileIdSchema.parse(row) }
      }
      const result = profileUpsertSchema.safeParse(row)
      if (!result.success) {
        throw new Error(`Некорректная запись JSON #${index + 1}`)
      }
      return result.data
    })
  }

  const lines = trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const header = lines[0]?.toLowerCase() ?? ''
  if (header.includes('id') && (header.includes(',') || header.includes(';'))) {
    const delimiter = header.includes(';') ? ';' : ','
    const columns = header.split(delimiter).map((col) => col.trim())
    const idIndex = columns.findIndex((col) => col === 'id' || col === 'profile_id')
    if (idIndex < 0) {
      throw new Error('CSV должен содержать колонку id или profile_id')
    }
    return lines.slice(1).map((line) => {
      const cells = line.split(delimiter).map((cell) => cell.trim())
      const id = profileIdSchema.parse(cells[idIndex] ?? '')
      const labelIndex = columns.findIndex((col) => col === 'label')
      const hostIndex = columns.findIndex((col) => col === 'proxy_host' || col === 'proxyhost')
      const portIndex = columns.findIndex((col) => col === 'proxy_port' || col === 'proxyport')
      const typeIndex = columns.findIndex((col) => col === 'proxy_type' || col === 'proxytype')
      const portRaw = portIndex >= 0 ? cells[portIndex] : ''
      return profileUpsertSchema.parse({
        id,
        label: labelIndex >= 0 ? cells[labelIndex] : id,
        proxyHost: hostIndex >= 0 ? cells[hostIndex] || null : undefined,
        proxyPort: portRaw ? Number(portRaw) : undefined,
        proxyType: typeIndex >= 0 ? cells[typeIndex] || null : undefined
      })
    })
  }

  return splitLoose(trimmed).map((id) => ({ id: profileIdSchema.parse(id) }))
}
