import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  DEFAULT_API_BASE_URL,
  DEFAULT_DRY_RUN_MODE,
  DEFAULT_SCREENSHOT_ID_REGEX,
  DEFAULT_TIMINGS,
  DEFAULT_VERIFY_PROXY_BEFORE_START
} from '../../shared/constants'
import { DEFAULT_SCENARIO } from '../../shared/scenario'
import type { AppSettings } from '../../shared/types'

export type SqliteDatabase = Database.Database

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS allowed_profiles (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL DEFAULT '',
  uid TEXT,
  proxy_host TEXT,
  proxy_port INTEGER,
  proxy_type TEXT,
  proxy_user TEXT,
  proxy_pass TEXT,
  last_ip TEXT,
  proxy_status TEXT NOT NULL DEFAULT 'unknown',
  enabled_for_queue INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  last_status TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL,
  total_count INTEGER NOT NULL DEFAULT 0,
  completed_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  pair_index INTEGER NOT NULL,
  status TEXT NOT NULL,
  planned_duration_sec INTEGER,
  error_message TEXT,
  started_at TEXT,
  closed_at TEXT,
  FOREIGN KEY (batch_id) REFERENCES batches(id)
);

CREATE TABLE IF NOT EXISTS logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp TEXT NOT NULL,
  level TEXT NOT NULL,
  profile_id TEXT,
  batch_id TEXT,
  category TEXT NOT NULL,
  message TEXT NOT NULL,
  meta_json TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tasks_batch ON tasks(batch_id, pair_index);
CREATE INDEX IF NOT EXISTS idx_logs_level ON logs(level, timestamp);
CREATE INDEX IF NOT EXISTS idx_logs_profile ON logs(profile_id);
`

export const DEFAULT_SETTINGS: AppSettings = {
  apiBaseUrl: DEFAULT_API_BASE_URL,
  apiKey: '',
  timings: {
    maxConcurrency: DEFAULT_TIMINGS.maxConcurrency,
    secondSlotStartDelaySec: { ...DEFAULT_TIMINGS.secondSlotStartDelaySec },
    taskDurationSec: { ...DEFAULT_TIMINGS.taskDurationSec },
    postTaskWaitSec: { ...DEFAULT_TIMINGS.postTaskWaitSec },
    cooldownBetweenPairsSec: { ...DEFAULT_TIMINGS.cooldownBetweenPairsSec }
  },
  verifyProxyBeforeStart: DEFAULT_VERIFY_PROXY_BEFORE_START,
  dryRunMode: DEFAULT_DRY_RUN_MODE,
  screenshotIdRegex: DEFAULT_SCREENSHOT_ID_REGEX,
  scenario: structuredClone(DEFAULT_SCENARIO)
}

export function openDatabase(filePath: string): SqliteDatabase {
  if (filePath !== ':memory:') {
    mkdirSync(dirname(filePath), { recursive: true })
  }

  const db = new Database(filePath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
  migrate(db)
  seedSettings(db)
  return db
}

export function migrate(db: SqliteDatabase): void {
  db.exec(SCHEMA_SQL)
  const columns = db.prepare('PRAGMA table_info(allowed_profiles)').all() as Array<{ name: string }>
  if (!columns.some((column) => column.name === 'uid')) {
    db.exec('ALTER TABLE allowed_profiles ADD COLUMN uid TEXT')
  }
}

function seedSettings(db: SqliteDatabase): void {
  const existing = db.prepare('SELECT value FROM settings WHERE key = ?').get('app') as
    | { value: string }
    | undefined
  if (!existing) {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(
      'app',
      JSON.stringify(DEFAULT_SETTINGS)
    )
  }
}

export function closeDatabase(db: SqliteDatabase): void {
  db.close()
}
