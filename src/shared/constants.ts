export const MAX_CONCURRENCY = 2

export const DEFAULT_API_BASE_URL = 'http://127.0.0.1:50325'

export const DEFAULT_TIMINGS = {
  maxConcurrency: MAX_CONCURRENCY,
  secondSlotStartDelaySec: { min: 3, max: 10 },
  taskDurationSec: { min: 30, max: 60 },
  postTaskWaitSec: { min: 40, max: 110 },
  cooldownBetweenPairsSec: { min: 20, max: 45 }
} as const

export const DEFAULT_VERIFY_PROXY_BEFORE_START = true
export const DEFAULT_DRY_RUN_MODE = true
export const DEFAULT_SCREENSHOT_ID_REGEX = String.raw`\b(?:(?=[A-Za-z0-9]*[A-Za-z])(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{6,12}|\d{1,12})\b`

export const HTTP_TIMEOUT_MS = 15_000
export const HTTP_RETRY_COUNT = 3
export const HTTP_RETRY_DELAY_MS = 400
export const CLOSE_POLL_INTERVAL_MS = 500
export const CLOSE_WAIT_TIMEOUT_MS = 60_000
export const PROXY_CHECK_TIMEOUT_MS = 12_000
export const IP_ECHO_URL = 'https://api.ipify.org?format=json'

export const IPC_CHANNELS = {
  profilesList: 'profiles:list',
  profilesAdd: 'profiles:add',
  profilesUpdate: 'profiles:update',
  profilesRemove: 'profiles:remove',
  profilesImport: 'profiles:import',
  profilesConfirmScreenshot: 'profiles:confirm-screenshot',
  profilesSyncMetadata: 'profiles:sync-metadata',
  profilesCheckProxy: 'profiles:check-proxy',
  batchesList: 'batches:list',
  batchesCreate: 'batches:create',
  batchesGet: 'batches:get',
  queueStart: 'queue:start',
  queuePause: 'queue:pause',
  queueResume: 'queue:resume',
  queueEmergencyStop: 'queue:emergency-stop',
  queueSnapshot: 'queue:snapshot',
  logsList: 'logs:list',
  logsExport: 'logs:export',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  apiPing: 'api:ping',
  apiAvailability: 'api:availability',
  eventQueue: 'event:queue',
  eventLog: 'event:log',
  eventSnapshot: 'event:snapshot',
  queueManualAction: 'queue:manual-action'
} as const
