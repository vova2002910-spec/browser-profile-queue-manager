import { AllowlistGuard } from '../src/main/api/allowlistGuard'
import { DryRunBrowserClient, type BrowserApi } from '../src/main/api/browserClient'
import { ProxyChecker } from '../src/main/proxy/checker'
import { QueueScheduler } from '../src/main/queue/scheduler'
import { TaskRunner } from '../src/main/runner/taskRunner'
import { AllowlistRepo } from '../src/main/storage/allowlistRepo'
import { closeDatabase, openDatabase, type SqliteDatabase } from '../src/main/storage/db'
import { LogsRepo } from '../src/main/storage/logsRepo'
import { QueueRepo } from '../src/main/storage/queueRepo'
import { SettingsRepo } from '../src/main/storage/settingsRepo'
import { DEFAULT_SCENARIO } from '../src/shared/scenario'
import type { AppSettings } from '../src/shared/types'

export interface TestContext {
  db: SqliteDatabase
  allowlist: AllowlistRepo
  queue: QueueRepo
  logs: LogsRepo
  settings: SettingsRepo
  guard: AllowlistGuard
  runner: TaskRunner
  scheduler: QueueScheduler
  close: () => void
}

export const FAST_SETTINGS: AppSettings = {
  apiBaseUrl: 'http://127.0.0.1:50325',
  apiKey: '',
  timings: {
    maxConcurrency: 2,
    secondSlotStartDelaySec: { min: 0, max: 0 },
    taskDurationSec: { min: 0, max: 0 },
    postTaskWaitSec: { min: 0, max: 0 },
    cooldownBetweenPairsSec: { min: 0, max: 0 }
  },
  verifyProxyBeforeStart: false,
  dryRunMode: true,
  screenshotIdRegex: String.raw`\b(?:(?=[A-Za-z0-9]*[A-Za-z])(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{6,12}|\d{1,12})\b`,
  scenario: { ...DEFAULT_SCENARIO, enabled: false }
}

export function createTestContext(options?: {
  settings?: AppSettings
  createDryRunClient?: (guard: AllowlistGuard) => BrowserApi
}): TestContext {
  const db = openDatabase(':memory:')
  const allowlist = new AllowlistRepo(db)
  const queue = new QueueRepo(db)
  const logs = new LogsRepo(db)
  const settings = new SettingsRepo(db)
  settings.set(options?.settings ?? FAST_SETTINGS)
  const guard = new AllowlistGuard(allowlist, logs)
  const runner = new TaskRunner({
    guard,
    allowlist,
    queue,
    logs,
    checker: new ProxyChecker()
  })
  const scheduler = new QueueScheduler({
    allowlist,
    queue,
    logs,
    settings,
    guard,
    runner,
    createLiveClient: () => new DryRunBrowserClient(guard),
    createDryRunClient: () => options?.createDryRunClient?.(guard) ?? new DryRunBrowserClient(guard)
  })

  return {
    db,
    allowlist,
    queue,
    logs,
    settings,
    guard,
    runner,
    scheduler,
    close: () => closeDatabase(db)
  }
}

export function seedProfiles(ctx: TestContext, count: number): string[] {
  const ids: string[] = []
  for (let i = 1; i <= count; i += 1) {
    const id = `profile-${String(i).padStart(2, '0')}`
    ctx.allowlist.upsert({ id, label: id, enabledForQueue: true })
    ids.push(id)
  }
  return ids
}
