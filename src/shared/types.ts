export type BatchStatus = 'DRAFT' | 'RUNNING' | 'PAUSED' | 'COMPLETED' | 'STOPPED' | 'FAILED'

export type TaskStatus =
  | 'PENDING'
  | 'CHECKING_PROXY'
  | 'STARTING'
  | 'RUNNING'
  | 'WAITING_MANUAL'
  | 'WAITING_COOLDOWN'
  | 'STOPPING'
  | 'CLOSED'
  | 'SKIPPED'
  | 'ERROR'

export type LogLevel = 'INFO' | 'WARN' | 'ERROR' | 'GUARD_BLOCK' | 'BLOCKED_BY_ALLOWLIST'

export type ProxyType = 'http' | 'https' | 'socks5'

export type ProxyStatus = 'unknown' | 'ok' | 'fail'

export interface RangeSec {
  min: number
  max: number
}

export interface TimingConfig {
  maxConcurrency: number
  secondSlotStartDelaySec: RangeSec
  taskDurationSec: RangeSec
  postTaskWaitSec: RangeSec
  cooldownBetweenPairsSec: RangeSec
}

export type TaskStepType =
  | 'goto'
  | 'checkSession'
  | 'waitForSelector'
  | 'click'
  | 'wait'
  | 'pauseForManual'

export type ScenarioPresetId = 'session-warmup' | 'manual-confirm' | 'custom'

export type ManualAction = 'continue' | 'skip' | 'close'

export type SessionIssueKind = 'CHECKPOINT' | 'AUTH_REQUIRED'

export interface TaskStep {
  id: string
  type: TaskStepType
  url?: string
  selector?: string
  timeoutMs?: number
  force?: boolean
  scrollIntoView?: boolean
  minMs?: number
  maxMs?: number
  message?: string
}

export interface CheckSessionConfig {
  loginSelectors: string[]
  loginPhrases: string[]
  loginUrlIncludes: string[]
  checkpointSelectors: string[]
  checkpointPhrases: string[]
  checkpointUrlIncludes: string[]
}

export interface ScenarioConfig {
  enabled: boolean
  presetId: ScenarioPresetId
  name: string
  steps: TaskStep[]
  targetUrl: string
  targetSelector: string
  pauseMinMs: number
  pauseMaxMs: number
  defaultTimeoutMs: number
  checkSession: CheckSessionConfig
}

export interface PageInspectResult {
  url: string
  title: string
  text: string
  matchedSelectors: string[]
}

export interface ClickStepOptions {
  timeoutMs: number
  force?: boolean
  scrollIntoView?: boolean
}

export interface AppSettings {
  apiBaseUrl: string
  apiKey: string
  timings: TimingConfig
  verifyProxyBeforeStart: boolean
  dryRunMode: boolean
  screenshotIdRegex: string
  scenario: ScenarioConfig
}

export interface AllowedProfile {
  id: string
  label: string
  uid: string | null
  proxyHost: string | null
  proxyPort: number | null
  proxyType: ProxyType | null
  proxyUser: string | null
  proxyPass: string | null
  lastIp: string | null
  proxyStatus: ProxyStatus
  enabledForQueue: boolean
  lastRunAt: string | null
  lastStatus: string | null
  createdAt: string
  updatedAt: string
}

export interface Batch {
  id: string
  name: string
  status: BatchStatus
  totalCount: number
  completedCount: number
  failedCount: number
  startedAt: string | null
  finishedAt: string | null
}

export interface Task {
  id: string
  batchId: string
  profileId: string
  pairIndex: number
  status: TaskStatus
  plannedDurationSec: number | null
  errorMessage: string | null
  startedAt: string | null
  closedAt: string | null
}

export interface LogEntry {
  id: number
  timestamp: string
  level: LogLevel
  profileId: string | null
  batchId: string | null
  category: string
  message: string
  metaJson: string | null
}

export interface SlotState {
  slot: 0 | 1
  taskId: string | null
  profileId: string | null
  label: string | null
  status: TaskStatus | null
  startedAt: string | null
  plannedDurationSec: number | null
}

export interface BarrierState {
  active: boolean
  pairIndex: number | null
  remainingMs: number
  kind: 'pair-close' | 'pair-cooldown' | 'second-slot-delay' | null
}

export interface QueueSnapshot {
  batch: Batch | null
  tasks: Task[]
  slots: [SlotState, SlotState]
  barrier: BarrierState
  paused: boolean
  emergency: boolean
  dryRunMode: boolean
  etaSec: number | null
  activeCount: number
}

export interface ProxyCheckResult {
  profileId: string
  ok: boolean
  ip: string | null
  latencyMs: number | null
  error: string | null
}

export interface ApiPingResult {
  ok: boolean
  message: string
}

export interface LogFilter {
  level?: LogLevel | 'ALL'
  category?: string
  profileId?: string
  batchId?: string
  search?: string
  limit?: number
}

export interface CreateBatchInput {
  name: string
  profileIds: string[]
}

export interface ProfileUpsertInput {
  id: string
  label?: string
  uid?: string | null
  proxyHost?: string | null
  proxyPort?: number | null
  proxyType?: ProxyType | null
  proxyUser?: string | null
  proxyPass?: string | null
  enabledForQueue?: boolean
}

export interface ScreenshotImportItem {
  id: string
  label?: string
}

export interface ProfileMetadataSyncResult {
  profileId: string
  ok: boolean
  name: string | null
  status: string | null
  proxyHost: string | null
  error: string | null
}

export const ACTIVE_TASK_STATUSES: TaskStatus[] = [
  'CHECKING_PROXY',
  'STARTING',
  'RUNNING',
  'WAITING_MANUAL',
  'WAITING_COOLDOWN',
  'STOPPING'
]

export const TERMINAL_TASK_STATUSES: TaskStatus[] = ['CLOSED', 'SKIPPED', 'ERROR']
