// Purpose: connected Drive accounts — list, connect via OAuth (every user connects their own), relabel, disconnect,
// dashboard totals (prd F2, F9; docs/spec-v3-access.md §8). The person who connects a Drive owns it.
import 'server-only'
import { randomBytes, createHash } from 'node:crypto'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/server/db'
import { driveAccounts, files, syncState, teamMembers, teams } from '@/server/db/schema'
import { AppError } from '@/server/api/errors'
import type { UserRow } from '@/server/api/actor'
import { accessibleDriveIds, assertDriveManager, userScope, visibleFilesSql } from '@/server/access'
import { encrypt, decrypt } from '@/server/crypto'
import { writeAudit } from '@/server/audit'
import { log } from '@/server/log'
import { exchangeCode, getDriveAbout, getGoogleProfile, getRootFolderId, revokeToken } from '@/server/google/oauth'
import { forgetAccessToken } from '@/server/google/tokens'
import { forgetUser } from '@/server/user-cache'
import { toFileItems } from '@/server/services/items'

export const DRIVE_COLOR_COUNT = 8

export const UpdateDriveSchema = z
  .object({
    label: z.string().trim().min(1).max(80).optional(),
    color: z.number().int().min(1).max(DRIVE_COLOR_COUNT).optional(),
    inPool: z.boolean().optional(), // OD-137: take automatic uploads
  })
  .refine((v) => v.label !== undefined || v.color !== undefined || v.inPool !== undefined, 'Nothing to update')

const PUBLIC_COLUMNS = {
  id: driveAccounts.id,
  email: driveAccounts.email,
  label: driveAccounts.label,
  color: driveAccounts.color,
  status: driveAccounts.status,
  quotaUsed: driveAccounts.quotaUsed,
  quotaTotal: driveAccounts.quotaTotal,
  lastSyncedAt: driveAccounts.lastSyncedAt,
  syncStatus: syncState.status,
  inPool: driveAccounts.inPool,
}

/**
 * Drives the user can see. `access: 'drive'` = whole Drive; `'folders'` = only granted folders inside it
 * (prd F24), in which case Drive-wide storage numbers are withheld. `canEdit` is the right at the Drive root.
 */
export async function listDrivesForUser(user: UserRow) {
  const scope = await userScope(user)
  // The owner sees every Drive: no id list needed, which saves a query.
  const ids = scope.all ? null : await accessibleDriveIds(user)
  if (ids && ids.length === 0) return []
  const rows = await db
    .select({ ...PUBLIC_COLUMNS, lockedUntil: syncState.lockedUntil, syncUpdatedAt: syncState.updatedAt, hasError: sql<boolean>`${syncState.error} is not null` })
    .from(driveAccounts)
    .leftJoin(syncState, eq(syncState.driveAccountId, driveAccounts.id))
    .where(ids ? inArray(driveAccounts.id, ids) : undefined)
    .orderBy(driveAccounts.createdAt)
  const now = Date.now()
  return rows.map(({ lockedUntil, hasError, syncUpdatedAt, ...drive }) => {
    const whole = scope.all || scope.drives.has(drive.id)
    return {
      ...drive,
      // OD-138: a sync holds the lease, or the first scan has not finished yet.
      // A failing first scan shows as an error, not as endless "Scanning…".
      isSyncing: (lockedUntil !== null && lockedUntil.getTime() > now) || (drive.syncStatus === 'initial' && drive.status === 'active' && hasError !== true),
      // Bumped on every saved scan page and sync step (saveState), so the UI can show that a long scan is moving.
      syncUpdatedAt: syncUpdatedAt ? syncUpdatedAt.toISOString() : null,
      syncError: hasError === true, // only the flag: the stored text may hold Google details
      access: whole ? ('drive' as const) : ('folders' as const),
      quotaUsed: whole ? drive.quotaUsed : 0,
      quotaTotal: whole ? drive.quotaTotal : null,
      canEdit: drive.status === 'active' && (scope.all || scope.drives.get(drive.id) === true),
    }
  })
}

/** Relabel or recolour; only the Drive's owner, their team admin, or the platform owner. */
export async function updateDrive(actor: UserRow, id: string, input: z.infer<typeof UpdateDriveSchema>) {
  await assertDriveManager(actor, id)
  const rows = await db
    .update(driveAccounts)
    .set({ ...(input.label ? { label: input.label } : {}), ...(input.color ? { color: `drive-${input.color}` } : {}), ...(input.inPool !== undefined ? { inPool: input.inPool } : {}) })
    .where(eq(driveAccounts.id, id))
    .returning({ id: driveAccounts.id })
  if (rows.length === 0) throw new AppError('NOT_FOUND', 'Drive not found')
  return { id }
}

/** Revokes the token at Google (best effort) and drops the Drive with its whole index. */
export async function disconnectDrive(actor: UserRow, id: string) {
  await assertDriveManager(actor, id)
  const actorId = actor.id
  const [account] = await db.select().from(driveAccounts).where(eq(driveAccounts.id, id)).limit(1)
  if (!account) throw new AppError('NOT_FOUND', 'Drive not found')
  try {
    await revokeToken(decrypt(account.refreshTokenEnc))
  } catch (err) {
    log.warn('Token revoke failed during disconnect', { driveId: id, err: String(err) })
  }
  await db.delete(driveAccounts).where(eq(driveAccounts.id, id))
  await forgetAccessToken(id)
  forgetUser(actorId)
  await writeAudit('drive.disconnect', id, actorId)
  return { id }
}

/** PKCE pair + state for the consent redirect; the caller stores both in httpOnly cookies. */
export function newConnectChallenge() {
  const state = randomBytes(16).toString('hex')
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  return { state, verifier, challenge }
}

/**
 * Finishes OAuth: stores the encrypted refresh token and queues the first scan. Reconnecting a Google account that
 * someone else already connected is refused (it would hand their Drive to the caller), except for the owner.
 */
export async function completeDriveConnect(code: string, verifier: string, actor: UserRow) {
  const actorId = actor.id
  const tokens = await exchangeCode(code, verifier)
  if (!tokens.refresh_token) throw new AppError('UPSTREAM_ERROR', 'Google did not return offline access')
  const [profile, about, root] = await Promise.all([
    getGoogleProfile(tokens.access_token),
    getDriveAbout(tokens.access_token),
    getRootFolderId(tokens.access_token),
  ])
  const [existing] = await db.select({ createdBy: driveAccounts.createdBy }).from(driveAccounts).where(eq(driveAccounts.googleSub, profile.sub)).limit(1)
  if (existing && existing.createdBy && existing.createdBy !== actorId && actor.role !== 'owner') {
    throw new AppError('CONFLICT', 'This Google account is already connected by someone else')
  }
  const count = (await db.select({ id: driveAccounts.id }).from(driveAccounts)).length
  const quotaUsed = parseInt(about.storageQuota?.usage || '0', 10)
  const quotaTotal = about.storageQuota?.limit ? parseInt(about.storageQuota.limit, 10) : null
  const refreshTokenEnc = encrypt(tokens.refresh_token)

  const [account] = await db
    .insert(driveAccounts)
    .values({
      googleSub: profile.sub,
      email: profile.email,
      label: profile.email,
      color: `drive-${(count % DRIVE_COLOR_COUNT) + 1}`,
      rootFolderId: root.id,
      refreshTokenEnc,
      quotaUsed,
      quotaTotal,
      status: 'active',
      createdBy: actorId,
    })
    .onConflictDoUpdate({
      target: driveAccounts.googleSub,
      set: { refreshTokenEnc, email: profile.email, quotaUsed, quotaTotal, status: 'active', rootFolderId: root.id },
    })
    .returning()

  await db
    .insert(syncState)
    .values({ driveAccountId: account.id, status: 'initial' })
    .onConflictDoUpdate({ target: syncState.driveAccountId, set: { status: 'initial', error: null, scanPageToken: null, pageToken: null } })
  forgetUser(actorId) // the new Drive shows at once for the person who connected it and their team admins
  const leads = await db.select({ adminId: teams.adminId }).from(teamMembers).innerJoin(teams, eq(teams.id, teamMembers.teamId)).where(eq(teamMembers.userId, actorId))
  for (const lead of leads) forgetUser(lead.adminId)
  await writeAudit('drive.connect', account.id, actorId)
  return account.id
}

export async function dashboardFor(user: UserRow) {
  const scope = await userScope(user)
  // Drives and recent files load side by side; recent files are limited by the same visibility rule (whole Drives
  // or granted folders), so they never need the Drive list first.
  const [drives, recent] = await Promise.all([
    listDrivesForUser(user),
    db
      .select()
      .from(files)
      .where(and(visibleFilesSql(scope), eq(files.isFolder, false), eq(files.trashed, false)))
      .orderBy(desc(files.modifiedAt))
      .limit(12),
  ])
  const totals = drives.reduce(
    (acc, d) => ({ used: acc.used + Number(d.quotaUsed), total: acc.total + Number(d.quotaTotal ?? 0) }),
    { used: 0, total: 0 },
  )
  if (drives.length === 0) return { drives, totalStorage: totals, recentFiles: [] }
  return { drives, totalStorage: totals, recentFiles: await toFileItems(recent) }
}
