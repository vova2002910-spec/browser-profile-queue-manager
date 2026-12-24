import { z } from 'zod'
import { MAX_CONCURRENCY } from './constants'

export const rangeSecSchema = z
  .object({
    min: z.number().int().min(0).max(3600),
    max: z.number().int().min(0).max(3600)
  })
  .refine((value) => value.max >= value.min, {
    message: 'max должен быть >= min'
  })

export const timingConfigSchema = z.object({
  maxConcurrency: z.literal(MAX_CONCURRENCY),
  secondSlotStartDelaySec: rangeSecSchema,
  taskDurationSec: rangeSecSchema,
  postTaskWaitSec: rangeSecSchema,
  cooldownBetweenPairsSec: rangeSecSchema
})

const stringListSchema = z.array(z.string().trim().min(1).max(256)).max(40)

export const checkSessionConfigSchema = z.object({
  loginSelectors: stringListSchema,
  loginPhrases: stringListSchema,
  loginUrlIncludes: stringListSchema,
  checkpointSelectors: stringListSchema,
  checkpointPhrases: stringListSchema,
  checkpointUrlIncludes: stringListSchema
})

export const taskStepSchema = z.object({
  id: z.string().trim().min(1).max(64),
  type: z.enum(['goto', 'checkSession', 'waitForSelector', 'click', 'wait', 'pauseForManual']),
  url: z.string().trim().max(2048).optional(),
  selector: z.string().trim().max(512).optional(),
  timeoutMs: z.number().int().min(0).max(120_000).optional(),
  force: z.boolean().optional(),
  scrollIntoView: z.boolean().optional(),
  minMs: z.number().int().min(0).max(120_000).optional(),
  maxMs: z.number().int().min(0).max(120_000).optional(),
  message: z.string().trim().max(256).optional()
})

export const scenarioConfigSchema = z
  .object({
    enabled: z.boolean(),
    presetId: z.enum(['session-warmup', 'manual-confirm', 'custom']),
    name: z.string().trim().min(1).max(128),
    steps: z.array(taskStepSchema).max(40),
    targetUrl: z.string().trim().min(1).max(2048),
    targetSelector: z.string().trim().min(1).max(512),
    pauseMinMs: z.number().int().min(0).max(120_000),
    pauseMaxMs: z.number().int().min(0).max(120_000),
    defaultTimeoutMs: z.number().int().min(100).max(120_000),
    checkSession: checkSessionConfigSchema
  })
  .refine((value) => value.pauseMaxMs >= value.pauseMinMs, {
    message: 'pauseMaxMs должен быть >= pauseMinMs'
  })

export const appSettingsSchema = z.object({
  apiBaseUrl: z.string().url(),
  apiKey: z.string(),
  timings: timingConfigSchema,
  verifyProxyBeforeStart: z.boolean(),
  dryRunMode: z.boolean(),
  screenshotIdRegex: z
    .string()
    .trim()
    .min(1)
    .max(256)
    .refine((value) => {
      try {
        void new RegExp(value)
        return true
      } catch {
        return false
      }
    }, 'screenshotIdRegex должен быть корректным регулярным выражением'),
  scenario: scenarioConfigSchema
})

export const profileIdSchema = z
  .string()
  .trim()
  .min(1, 'profile_id не может быть пустым')
  .max(128)
  .regex(/^[A-Za-z0-9._:-]+$/, 'profile_id содержит недопустимые символы')

export const profileUidSchema = z
  .string()
  .trim()
  .max(64)
  .regex(/^[A-Za-z0-9._:-]*$/, 'uid содержит недопустимые символы')

export const proxyTypeSchema = z.enum(['http', 'https', 'socks5'])

export const profileUpsertSchema = z.object({
  id: profileIdSchema,
  label: z.string().trim().max(128).optional(),
  uid: profileUidSchema.nullable().optional(),
  proxyHost: z.string().trim().max(255).nullable().optional(),
  proxyPort: z.number().int().min(1).max(65535).nullable().optional(),
  proxyType: proxyTypeSchema.nullable().optional(),
  proxyUser: z.string().max(255).nullable().optional(),
  proxyPass: z.string().max(255).nullable().optional(),
  enabledForQueue: z.boolean().optional()
})

export const profileImportSchema = z.object({
  text: z.string().min(1)
})

export const screenshotImportConfirmSchema = z.object({
  items: z
    .array(
      z.object({
        id: profileIdSchema,
        label: z.string().trim().max(128).optional()
      })
    )
    .min(1)
    .max(200)
})

export const profileMetadataSyncSchema = z.object({
  ids: z.array(profileIdSchema).min(1).max(200)
})

export const profileRemoveSchema = z.object({
  id: profileIdSchema
})

export const profileCheckProxySchema = z.object({
  id: profileIdSchema
})

export const createBatchSchema = z.object({
  name: z.string().trim().min(1).max(128),
  profileIds: z.array(profileIdSchema).min(1).max(200)
})

export const batchIdSchema = z.object({
  batchId: z.string().min(1)
})

export const logFilterSchema = z.object({
  level: z.enum(['ALL', 'INFO', 'WARN', 'ERROR', 'GUARD_BLOCK', 'BLOCKED_BY_ALLOWLIST']).optional(),
  category: z.string().max(64).optional(),
  profileId: z.string().max(128).optional(),
  batchId: z.string().max(128).optional(),
  search: z.string().max(256).optional(),
  limit: z.number().int().min(1).max(5000).optional()
})

export const logExportSchema = z.object({
  format: z.enum(['json', 'csv']),
  filter: logFilterSchema.optional()
})

export const settingsPatchSchema = appSettingsSchema.partial().extend({
  timings: timingConfigSchema.optional(),
  scenario: scenarioConfigSchema.optional()
})

export const manualActionSchema = z.object({
  taskId: z.string().min(1).max(128),
  action: z.enum(['continue', 'skip', 'close'])
})

export type AppSettingsInput = z.infer<typeof appSettingsSchema>
export type ProfileUpsertPayload = z.infer<typeof profileUpsertSchema>
export type CreateBatchPayload = z.infer<typeof createBatchSchema>
