import type { LogEntry, LogFilter, LogLevel } from '../../shared/types'
import type { SqliteDatabase } from './db'

interface LogRow {
  id: number
  timestamp: string
  level: string
  profile_id: string | null
  batch_id: string | null
  category: string
  message: string
  meta_json: string | null
}

export interface LogWriteInput {
  level: LogLevel
  profileId?: string | null
  batchId?: string | null
  category: string
  message: string
  meta?: Record<string, unknown> | null
}

function mapRow(row: LogRow): LogEntry {
  return {
    id: row.id,
    timestamp: row.timestamp,
    level: row.level as LogLevel,
    profileId: row.profile_id,
    batchId: row.batch_id,
    category: row.category,
    message: row.message,
    metaJson: row.meta_json
  }
}

export class LogsRepo {
  onInsert: ((entry: LogEntry) => void) | null = null

  constructor(private readonly db: SqliteDatabase) {}

  insert(input: LogWriteInput): LogEntry {
    const timestamp = new Date().toISOString()
    const result = this.db
      .prepare(
        `INSERT INTO logs (timestamp, level, profile_id, batch_id, category, message, meta_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        timestamp,
        input.level,
        input.profileId ?? null,
        input.batchId ?? null,
        input.category,
        input.message,
        input.meta ? JSON.stringify(input.meta) : null
      )

    const row = this.db.prepare('SELECT * FROM logs WHERE id = ?').get(result.lastInsertRowid) as LogRow
    const entry = mapRow(row)
    this.onInsert?.(entry)
    return entry
  }

  list(filter: LogFilter = {}): LogEntry[] {
    const clauses: string[] = []
    const params: unknown[] = []

    if (filter.level && filter.level !== 'ALL') {
      clauses.push('level = ?')
      params.push(filter.level)
    }
    if (filter.category) {
      clauses.push('category = ?')
      params.push(filter.category)
    }
    if (filter.profileId) {
      clauses.push('profile_id = ?')
      params.push(filter.profileId)
    }
    if (filter.batchId) {
      clauses.push('batch_id = ?')
      params.push(filter.batchId)
    }
    if (filter.search) {
      clauses.push('(message LIKE ? OR profile_id LIKE ? OR category LIKE ?)')
      const like = `%${filter.search}%`
      params.push(like, like, like)
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const limit = filter.limit ?? 500
    const rows = this.db
      .prepare(`SELECT * FROM logs ${where} ORDER BY id DESC LIMIT ?`)
      .all(...params, limit) as LogRow[]
    return rows.map(mapRow)
  }
}
