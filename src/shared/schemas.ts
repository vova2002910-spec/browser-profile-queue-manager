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
    }, 'screenshotIdRegex должен быть корректным регулярным выражением')
})

export const profileIdSchema = z
  .string()
  .trim()
  .min(1, 'profile_id не может быть пустым')
  .max(128)
  .regex(/^[A-Za-z0-9._:-]+$/, 'profile_id содержит недопустимые символы')

export const proxyTypeSchema = z.enum(['http', 'https', 'socks5'])

export const profileUpsertSchema = z.object({
  id: profileIdSchema,
  label: z.string().trim().max(128).optional(),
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
  timings: timingConfigSchema.optional()
})

export type AppSettingsInput = z.infer<typeof appSettingsSchema>
export type ProfileUpsertPayload = z.infer<typeof profileUpsertSchema>
export type CreateBatchPayload = z.infer<typeof createBatchSchema>
