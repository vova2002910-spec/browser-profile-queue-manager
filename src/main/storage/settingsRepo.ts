import { appSettingsSchema } from '../../shared/schemas'
import type { AppSettings } from '../../shared/types'
import { DEFAULT_SETTINGS, type SqliteDatabase } from './db'

export class SettingsRepo {
  constructor(private readonly db: SqliteDatabase) {}

  get(): AppSettings {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get('app') as
      | { value: string }
      | undefined
    if (!row) {
      return structuredClone(DEFAULT_SETTINGS)
    }
    try {
      const parsed = appSettingsSchema.parse({
        ...DEFAULT_SETTINGS,
        ...JSON.parse(row.value),
        timings: {
          ...DEFAULT_SETTINGS.timings,
          ...(JSON.parse(row.value).timings ?? {})
        }
      })
      return {
        ...parsed,
        timings: {
          ...parsed.timings,
          maxConcurrency: 2
        }
      }
    } catch {
      return structuredClone(DEFAULT_SETTINGS)
    }
  }

  set(settings: AppSettings): AppSettings {
    const normalized = appSettingsSchema.parse({
      ...settings,
      timings: {
        ...settings.timings,
        maxConcurrency: 2
      }
    })
    this.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES ('app', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(JSON.stringify(normalized))
    return normalized
  }
}
