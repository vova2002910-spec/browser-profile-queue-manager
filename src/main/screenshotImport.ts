import { profileIdSchema } from '../shared/schemas'
import type { AllowedProfile } from '../shared/types'
import type { AllowlistRepo } from './storage/allowlistRepo'
import type { LogsRepo } from './storage/logsRepo'

export interface ScreenshotImportItem {
  id: string
  label?: string
}

export function confirmScreenshotImport(
  allowlist: AllowlistRepo,
  logs: LogsRepo,
  items: ScreenshotImportItem[]
): AllowedProfile[] {
  const saved: AllowedProfile[] = []
  const seen = new Set<string>()

  for (const item of items) {
    const id = profileIdSchema.parse(item.id)
    if (seen.has(id)) {
      continue
    }
    seen.add(id)
    saved.push(
      allowlist.upsert({
        id,
        label: item.label?.trim() || id,
        enabledForQueue: true
      })
    )
  }

  logs.insert({
    level: 'INFO',
    category: 'IMPORT_FROM_SCREENSHOT',
    message: `IMPORT_FROM_SCREENSHOT: добавлено профилей: ${saved.length}`,
    meta: { count: saved.length, ids: saved.map((row) => row.id) }
  })

  return saved
}
