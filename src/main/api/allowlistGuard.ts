import type { AllowlistRepo } from '../storage/allowlistRepo'
import type { LogsRepo } from '../storage/logsRepo'

export class AllowlistViolationError extends Error {
  readonly profileId: string

  constructor(profileId: string, message: string) {
    super(message)
    this.name = 'AllowlistViolationError'
    this.profileId = profileId
  }
}

export class AllowlistGuard {
  constructor(
    private readonly allowlist: AllowlistRepo,
    private readonly logs: LogsRepo
  ) {}

  assertProfileAllowed(profileId: string, batchId?: string | null): void {
    const normalized = typeof profileId === 'string' ? profileId.trim() : ''
    if (!normalized) {
      this.logs.insert({
        level: 'GUARD_BLOCK',
        profileId: normalized || null,
        batchId: batchId ?? null,
        category: 'allowlist',
        message: 'Пустой profile_id отклонён AllowlistGuard',
        meta: { reason: 'empty_id' }
      })
      throw new AllowlistViolationError(normalized, 'Пустой profile_id запрещён')
    }

    if (!this.allowlist.has(normalized)) {
      this.logs.insert({
        level: 'GUARD_BLOCK',
        profileId: normalized,
        batchId: batchId ?? null,
        category: 'allowlist',
        message: `profile_id ${normalized} отсутствует в allowed_profiles`,
        meta: { reason: 'not_allowlisted' }
      })
      throw new AllowlistViolationError(
        normalized,
        `Профиль ${normalized} не входит в белый список allowed_profiles`
      )
    }
  }
}
