// Purpose: admin-editable settings stored as data (design.md §7); read with typed defaults.
import 'server-only'
import { inArray } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/server/db'
import { settings } from '@/server/db/schema'
import { writeAudit } from '@/server/audit'
import { requestMemo } from '@/server/request-cache'
import { DEFAULT_MAX_UPLOAD_BYTES } from '@/server/upload-rules'

export const SettingsSchema = z.object({
  copy_link_default: z.enum(['edit', 'view']).default('edit'),
  copy_link_expiry_days: z.number().int().min(1).max(365).nullable().default(null),
  upload_max_bytes: z.number().int().min(1).max(1024 ** 4).default(DEFAULT_MAX_UPLOAD_BYTES),
})
export type Settings = z.infer<typeof SettingsSchema>
export const UpdateSettingsSchema = SettingsSchema.partial()

const KEYS = Object.keys(SettingsSchema.shape) as (keyof Settings)[]

/** Stored values are JSON; anything unreadable falls back to the default. */
export function getSettings(): Promise<Settings> {
  return requestMemo('settings', loadSettings)
}

async function loadSettings(): Promise<Settings> {
  const rows = await db.select().from(settings).where(inArray(settings.key, KEYS))
  const raw: Record<string, unknown> = {}
  for (const row of rows) {
    try {
      raw[row.key] = JSON.parse(row.value)
    } catch {
      raw[row.key] = row.value // legacy plain-text value such as "edit"
    }
  }
  const parsed = SettingsSchema.safeParse(raw)
  return parsed.success ? parsed.data : SettingsSchema.parse({})
}

export async function updateSettings(userId: string, input: z.infer<typeof UpdateSettingsSchema>): Promise<Settings> {
  const now = new Date()
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue
    const stored = JSON.stringify(value)
    await db.insert(settings).values({ key, value: stored, updatedBy: userId, updatedAt: now }).onConflictDoUpdate({ target: settings.key, set: { value: stored, updatedBy: userId, updatedAt: now } })
  }
  await writeAudit('settings.update', Object.keys(input).join(','), userId)
  return getSettings()
}
