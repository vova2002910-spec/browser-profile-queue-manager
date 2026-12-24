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

  allowlistGuard(userId: string, batchId?: string | null): void {
    const normalized = typeof userId === 'string' ? userId.trim() : ''
    if (!normalized) {
      this.writeBlock(
        normalized,
        batchId,
        'empty_id',
        'BLOCKED_BY_ALLOWLIST: пустой user_id отклонён allowlistGuard'
      )
      throw new AllowlistViolationError(normalized, 'Пустой user_id запрещён')
    }

    if (!this.allowlist.has(normalized)) {
      this.writeBlock(
        normalized,
        batchId,
        'not_allowlisted',
        `BLOCKED_BY_ALLOWLIST: user_id ${normalized} отсутствует в SQLite allowlist`
      )
      throw new AllowlistViolationError(
        normalized,
        `Профиль ${normalized} не входит в белый список allowed_profiles`
      )
    }
  }

  assertProfileAllowed(profileId: string, batchId?: string | null): void {
    this.allowlistGuard(profileId, batchId)
  }

  private writeBlock(
    userId: string,
    batchId: string | null | undefined,
    reason: string,
    message: string
  ): void {
    this.logs.insert({
      level: 'BLOCKED_BY_ALLOWLIST',
      profileId: userId || null,
      batchId: batchId ?? null,
      category: 'BLOCKED_BY_ALLOWLIST',
      message,
      meta: { reason, audit: 'BLOCKED_BY_ALLOWLIST' }
    })
    this.logs.insert({
      level: 'GUARD_BLOCK',
      profileId: userId || null,
      batchId: batchId ?? null,
      category: 'allowlist',
      message: `GUARD_BLOCK: ${message}`,
      meta: { reason, audit: 'BLOCKED_BY_ALLOWLIST' }
    })
  }
}

export function allowlistGuard(
  guard: AllowlistGuard,
  userId: string,
  batchId?: string | null
): void {
  guard.allowlistGuard(userId, batchId)
}
