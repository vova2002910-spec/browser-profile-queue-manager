import type { AllowedProfile, AppSettings, Task } from '../../../shared/types'
import type { BrowserApi } from '../../api/browserClient'
import type { LogsRepo } from '../../storage/logsRepo'

export interface TaskPluginContext {
  task: Task
  profile: AllowedProfile
  settings: AppSettings
  browser: BrowserApi
  logs: LogsRepo
  dryRun: boolean
  signal: AbortSignal
  wait: (ms: number) => Promise<void>
}

export interface TaskPlugin {
  id: string
  title: string
  run(ctx: TaskPluginContext): Promise<void>
}
