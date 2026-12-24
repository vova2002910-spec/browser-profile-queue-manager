import type { AllowedProfile, ProfileUpsertInput, ProxyStatus, ProxyType } from '../../shared/types'
import type { SqliteDatabase } from './db'

interface ProfileRow {
  id: string
  label: string
  uid: string | null
  proxy_host: string | null
  proxy_port: number | null
  proxy_type: string | null
  proxy_user: string | null
  proxy_pass: string | null
  last_ip: string | null
  proxy_status: string
  enabled_for_queue: number
  last_run_at: string | null
  last_status: string | null
  created_at: string
  updated_at: string
}

function nowIso(): string {
  return new Date().toISOString()
}

function mapRow(row: ProfileRow): AllowedProfile {
  return {
    id: row.id,
    label: row.label,
    uid: row.uid,
    proxyHost: row.proxy_host,
    proxyPort: row.proxy_port,
    proxyType: (row.proxy_type as ProxyType | null) ?? null,
    proxyUser: row.proxy_user,
    proxyPass: row.proxy_pass,
    lastIp: row.last_ip,
    proxyStatus: (row.proxy_status as ProxyStatus) || 'unknown',
    enabledForQueue: row.enabled_for_queue === 1,
    lastRunAt: row.last_run_at,
    lastStatus: row.last_status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export class AllowlistRepo {
  constructor(private readonly db: SqliteDatabase) {}

  list(): AllowedProfile[] {
    const rows = this.db
      .prepare('SELECT * FROM allowed_profiles ORDER BY created_at ASC, id ASC')
      .all() as ProfileRow[]
    return rows.map(mapRow)
  }

  listEnabled(): AllowedProfile[] {
    return this.list().filter((profile) => profile.enabledForQueue)
  }

  get(id: string): AllowedProfile | null {
    const row = this.db.prepare('SELECT * FROM allowed_profiles WHERE id = ?').get(id) as
      | ProfileRow
      | undefined
    return row ? mapRow(row) : null
  }

  has(id: string): boolean {
    const row = this.db.prepare('SELECT 1 AS ok FROM allowed_profiles WHERE id = ?').get(id) as
      | { ok: number }
      | undefined
    return Boolean(row)
  }

  upsert(input: ProfileUpsertInput): AllowedProfile {
    const existing = this.get(input.id)
    const timestamp = nowIso()
    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO allowed_profiles (
            id, label, uid, proxy_host, proxy_port, proxy_type, proxy_user, proxy_pass,
            last_ip, proxy_status, enabled_for_queue, last_run_at, last_status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'unknown', ?, NULL, NULL, ?, ?)`
        )
        .run(
          input.id,
          input.label?.trim() || input.id,
          input.uid?.trim() || null,
          input.proxyHost ?? null,
          input.proxyPort ?? null,
          input.proxyType ?? null,
          input.proxyUser ?? null,
          input.proxyPass ?? null,
          input.enabledForQueue === false ? 0 : 1,
          timestamp,
          timestamp
        )
    } else {
      this.db
        .prepare(
          `UPDATE allowed_profiles SET
            label = ?,
            uid = ?,
            proxy_host = ?,
            proxy_port = ?,
            proxy_type = ?,
            proxy_user = ?,
            proxy_pass = ?,
            enabled_for_queue = ?,
            updated_at = ?
          WHERE id = ?`
        )
        .run(
          input.label?.trim() || existing.label,
          input.uid === undefined ? existing.uid : input.uid?.trim() || null,
          input.proxyHost === undefined ? existing.proxyHost : input.proxyHost,
          input.proxyPort === undefined ? existing.proxyPort : input.proxyPort,
          input.proxyType === undefined ? existing.proxyType : input.proxyType,
          input.proxyUser === undefined ? existing.proxyUser : input.proxyUser,
          input.proxyPass === undefined ? existing.proxyPass : input.proxyPass,
          (input.enabledForQueue ?? existing.enabledForQueue) ? 1 : 0,
          timestamp,
          input.id
        )
    }
    const saved = this.get(input.id)
    if (!saved) {
      throw new Error(`Не удалось сохранить профиль ${input.id}`)
    }
    return saved
  }

  importIds(ids: string[]): AllowedProfile[] {
    const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))]
    const tx = this.db.transaction((profileIds: string[]) => {
      for (const id of profileIds) {
        if (!this.has(id)) {
          this.upsert({ id, label: id, enabledForQueue: true })
        }
      }
    })
    tx(unique)
    return unique.map((id) => this.get(id)).filter((row): row is AllowedProfile => row !== null)
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM allowed_profiles WHERE id = ?').run(id)
  }

  updateProxyResult(id: string, status: ProxyStatus, ip: string | null): void {
    this.db
      .prepare(
        `UPDATE allowed_profiles
         SET proxy_status = ?, last_ip = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(status, ip, nowIso(), id)
  }

  updateRunStatus(id: string, lastStatus: string): void {
    const timestamp = nowIso()
    this.db
      .prepare(
        `UPDATE allowed_profiles
         SET last_status = ?, last_run_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(lastStatus, timestamp, timestamp, id)
  }
}
