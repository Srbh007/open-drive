// Purpose: platform theme set by owner/admins (prd F26) — validated colours, a fixed font list and radius,
// rendered as CSS variables that override src/styles/tokens.css on every page without a redeploy.
import 'server-only'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/server/db'
import { settings } from '@/server/db/schema'
import { AppError } from '@/server/api/errors'
import { writeAudit } from '@/server/audit'
import { contrast, onColor } from '@/lib/color'

const HEX = /^#[0-9a-fA-F]{6}$/

/** Font stacks are fixed here; the setting only picks a key, so no user text ever reaches CSS. */
export const FONT_STACKS = {
  segoe: '"Segoe UI Variable", "Segoe UI", var(--font-inter, Inter), Inter, system-ui, sans-serif',
  inter: 'var(--font-inter, Inter), Inter, "Segoe UI", system-ui, sans-serif',
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  serif: 'Georgia, Cambria, "Times New Roman", serif',
  mono: '"Cascadia Mono", "JetBrains Mono", ui-monospace, monospace',
} as const
export type FontKey = keyof typeof FONT_STACKS

const Palette = z.object({ primary: z.string().regex(HEX), background: z.string().regex(HEX), surface: z.string().regex(HEX) })

export const AppearanceSchema = z.object({
  light: Palette,
  dark: Palette,
  font: z.enum(Object.keys(FONT_STACKS) as [FontKey, ...FontKey[]]),
  radius: z.number().int().min(0).max(16),
})
export type Appearance = z.infer<typeof AppearanceSchema>

/** Defaults equal tokens.css, so "Reset to default" restores the shipped Windows 11 look. */
export const DEFAULT_APPEARANCE: Appearance = {
  light: { primary: '#005FB8', background: '#F3F3F3', surface: '#FFFFFF' },
  dark: { primary: '#60CDFF', background: '#202020', surface: '#272727' },
  font: 'segoe',
  radius: 6,
}

/** Text colours of tokens.css (not themeable: they anchor the contrast checks). */
export const TEXT_COLORS = { light: '#1A1A1A', dark: '#FFFFFF' } as const
const SETTINGS_KEY = 'appearance'
const CACHE_TTL_MS = 30_000

/** Refuses themes people could not read: text 4.5:1 on background and surface, primary 3:1 on background. */
export function assertReadable(a: Appearance): void {
  for (const mode of ['light', 'dark'] as const) {
    const p = a[mode]
    const name = mode === 'light' ? 'Light' : 'Dark'
    if (contrast(TEXT_COLORS[mode], p.background) < 4.5) throw new AppError('UNPROCESSABLE', `${name} theme: text would be hard to read on this background`)
    if (contrast(TEXT_COLORS[mode], p.surface) < 4.5) throw new AppError('UNPROCESSABLE', `${name} theme: text would be hard to read on this panel colour`)
    if (contrast(p.primary, p.background) < 3) throw new AppError('UNPROCESSABLE', `${name} theme: the primary colour does not stand out from the background`)
  }
}

/** CSS that overrides the tokens; every value comes from a validated pattern or a fixed allow-list. */
export function themeCss(a: Appearance): string {
  const palette = (p: Appearance['light']) =>
    `--color-primary:${p.primary};--color-on-primary:${onColor(p.primary)};--color-bg:${p.background};--color-surface:${p.surface};`
  const r = a.radius
  return (
    `:root{${palette(a.light)}--font-sans:${FONT_STACKS[a.font]};--radius-sm:${Math.max(0, r - 2)}px;--radius-md:${r}px;--radius-lg:${r + 2}px;}` +
    `.dark{${palette(a.dark)}}`
  )
}

let cached: { value: Appearance; at: number } | null = null

/** Current theme (30 s per-instance cache, cleared on save); anything unreadable falls back to defaults. */
export async function getAppearance(): Promise<Appearance> {
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value
  let value = DEFAULT_APPEARANCE
  try {
    const [row] = await db.select().from(settings).where(eq(settings.key, SETTINGS_KEY)).limit(1)
    const parsed = row ? AppearanceSchema.safeParse(JSON.parse(row.value)) : null
    if (parsed?.success) value = parsed.data
  } catch {
    value = DEFAULT_APPEARANCE // a broken or missing theme must never take the whole site down
  }
  cached = { value, at: Date.now() }
  return value
}

/** What the Appearance screen needs: current theme, defaults for Reset, and the fixed text colours. */
export async function appearanceForEditor() {
  return { appearance: await getAppearance(), defaults: DEFAULT_APPEARANCE, textColors: TEXT_COLORS }
}

export async function saveAppearance(userId: string, input: Appearance): Promise<Appearance> {
  assertReadable(input)
  const value = JSON.stringify(input)
  const now = new Date()
  await db
    .insert(settings)
    .values({ key: SETTINGS_KEY, value, updatedBy: userId, updatedAt: now })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedBy: userId, updatedAt: now } })
  cached = null
  await writeAudit('settings.appearance', `font=${input.font} radius=${input.radius}`, userId)
  return input
}
