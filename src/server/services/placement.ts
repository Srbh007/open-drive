// Purpose: automatic upload placement (OD-137) — pool Drives, round robin, space reservations, upload plans (spec-od137 Builder A).
import 'server-only'
import { randomUUID } from 'node:crypto'
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/server/db'
import { cacheEntries, driveAccounts, files, uploadReservations } from '@/server/db/schema'
import { AppError } from '@/server/api/errors'
import type { UserRow } from '@/server/api/actor'
import { loadFileForActor, userScope } from '@/server/access'
import { MAX_FOLDER_DEPTH } from '@/server/folder-scope'
import { loadCustomFolder } from '@/server/services/custom-folders'
import { freshQuota, reservedBytes, type Quota, type Tx } from '@/server/services/placement-quota'
import { customSubfolders, directoriesOf, lastSegment, parentDir, partFolders, realFolders, type Folder, type PartNeed } from '@/server/services/placement-folders'
import { assertUploadAllowed, FileNameSchema } from '@/server/upload-rules'
import { writeAudit } from '@/server/audit'
import { MSG } from '@/lib/messages'
import { formatBytes } from '@/lib/format'
import type { PoolDrive, StoragePool, UploadAssignment, UploadPlan } from '@/lib/types'

// Release, cancel and cleanup live in placement-quota.ts; re-exported so callers keep one import (spec contract).
export { cancelPlan, freshQuota, purgeExpiredReservations, QUOTA_TTL_SECONDS, releaseReservation } from '@/server/services/placement-quota'

export const RESERVATION_TTL_MS = 24 * 60 * 60 * 1000
const RR_TTL_MS = 30 * 24 * 60 * 60 * 1000
/** Cap on distinct folders in one plan, so a plan stays inside the route's time limit. */
export const MAX_PLAN_DIRECTORIES = 500


/** A pool Drive with the server-only fields placement needs (rootFolderId never leaves the server). */
type Candidate = { id: string; label: string; color: string; rootFolderId: string }

/** Active, in-pool Drives the user may write as a whole, in round-robin order (createdAt, then id). */
async function poolCandidates(user: UserRow): Promise<Candidate[]> {
  const scope = await userScope(user)
  const rows = await db
    .select({ id: driveAccounts.id, label: driveAccounts.label, color: driveAccounts.color, rootFolderId: driveAccounts.rootFolderId })
    .from(driveAccounts)
    .where(and(eq(driveAccounts.status, 'active'), eq(driveAccounts.inPool, true)))
    .orderBy(asc(driveAccounts.createdAt), asc(driveAccounts.id))
  // Folder-only grants never take automatic uploads (spec "Who may use what").
  return rows.filter((d) => scope.all || scope.drives.get(d.id) === true)
}

/** Free bytes per Drive after reservations; null = unlimited. */
function freeMap(ids: string[], quotas: Map<string, Quota>, reserved: Map<string, number>): Map<string, number | null> {
  return new Map(
    ids.map((id) => {
      const q = quotas.get(id) ?? { used: 0, total: null }
      return [id, q.total === null ? null : Math.max(0, q.total - q.used - (reserved.get(id) ?? 0))]
    }),
  )
}

async function quotasFor(ids: string[]): Promise<Map<string, Quota>> {
  const list = await Promise.all(ids.map((id) => freshQuota(id)))
  return new Map(ids.map((id, i) => [id, list[i]]))
}

/** Largest free space among Drives; null when any is unlimited, 0 when there are none. */
function largestFree(free: Map<string, number | null>): number | null {
  let largest = 0
  for (const value of free.values()) {
    if (value === null) return null
    largest = Math.max(largest, value)
  }
  return largest
}

function fits(free: number | null | undefined, needed: number): boolean {
  return free === null || (free !== undefined && free >= needed)
}

// ---------- Round robin ----------

const rrKey = (userId: string) => `rr:${userId}`

/** Last Drive used by this user, read straight from Postgres (never the per-instance memory layer) so every server agrees. */
async function readPointer(exec: Pick<Tx, 'select'>, userId: string): Promise<string | null> {
  const [row] = await exec
    .select({ value: cacheEntries.value })
    .from(cacheEntries)
    .where(and(eq(cacheEntries.key, rrKey(userId)), gt(cacheEntries.expiresAt, sql`now()`)))
    .limit(1)
  return row?.value ?? null
}

/** Saves the round-robin pointer; called inside the reservation transaction. */
async function writePointer(exec: Pick<Tx, 'insert'>, userId: string, value: string): Promise<void> {
  const key = rrKey(userId)
  const expiresAt = new Date(Date.now() + RR_TTL_MS)
  await exec.insert(cacheEntries).values({ key, value, expiresAt }).onConflictDoUpdate({ target: cacheEntries.key, set: { value, expiresAt } })
}

/** Candidates starting after the last used Drive (D2); from the first when it is gone. */
function turnOrder<T extends { id: string }>(list: T[], lastId: string | null): T[] {
  const at = lastId ? list.findIndex((d) => d.id === lastId) : -1
  return [...list.slice(at + 1), ...list.slice(0, at + 1)]
}

function pickDrive<T extends { id: string }>(list: T[], lastId: string | null, needed: number, free: Map<string, number | null>): T | null {
  return turnOrder(list, lastId).find((d) => fits(free.get(d.id), needed)) ?? null
}

export async function poolDrives(user: UserRow): Promise<PoolDrive[]> {
  const candidates = await poolCandidates(user)
  const ids = candidates.map((d) => d.id)
  const [quotas, reserved] = await Promise.all([quotasFor(ids), reservedBytes(db, ids)])
  const free = freeMap(ids, quotas, reserved)
  return candidates.map((d) => ({ id: d.id, label: d.label, color: d.color, freeBytes: free.get(d.id) ?? null, totalBytes: quotas.get(d.id)?.total ?? null, inPool: true }))
}

export async function storagePool(user: UserRow): Promise<StoragePool> {
  const [drives, lastId] = await Promise.all([poolDrives(user), readPointer(db, user.id)])
  const free = new Map(drives.map((d) => [d.id, d.freeBytes]))
  const next = turnOrder(drives, lastId).find((d) => d.freeBytes === null || d.freeBytes > 0)
  return { drives, largestFreeBytes: largestFree(free), nextDriveId: next?.id ?? null }
}

// ---------- Plan input ----------

export const UploadPlanSchema = z.object({
  mode: z.enum(['spread', 'whole']),
  customFolderId: z.string().uuid().optional(), // required for spread
  targetFolderId: z.string().uuid().optional(), // whole only: an existing folder → that folder's Drive (D3)
  files: z.array(z.object({ path: z.string().min(1).max(1024), size: z.number().int().nonnegative() })).min(1).max(5000),
})
type PlanInput = z.infer<typeof UploadPlanSchema>
type PlanFile = PlanInput['files'][number]

function assertModeFields(input: PlanInput): void {
  if (input.mode === 'spread' && !input.customFolderId) throw new AppError('VALIDATION', 'customFolderId is required for a spread upload')
  if (input.mode === 'spread' && input.targetFolderId) throw new AppError('VALIDATION', 'targetFolderId is only for a whole upload')
  if (input.mode === 'whole' && input.customFolderId) throw new AppError('VALIDATION', 'customFolderId is only for a spread upload')
}

/** Rejects bad paths, too many or too deep folders and mode/field mismatches before any Google or DB write. */
async function validatePlan(input: PlanInput): Promise<void> {
  assertModeFields(input)
  const seen = new Set<string>()
  let largest = input.files[0]
  for (const file of input.files) {
    if (seen.has(file.path)) throw new AppError('VALIDATION', `Duplicate path: ${file.path}`)
    seen.add(file.path)
    const segments = file.path.split('/')
    if (segments.length - 1 > MAX_FOLDER_DEPTH) throw new AppError('VALIDATION', `Folders are nested too deeply: ${file.path}`)
    for (const segment of segments) {
      if (segment === '' || segment === '.' || segment === '..' || !FileNameSchema.safeParse(segment).success) {
        throw new AppError('VALIDATION', `Invalid path: ${file.path}`)
      }
    }
    if (file.size > largest.size) largest = file
  }
  if (directoriesOf([...seen]).length > MAX_PLAN_DIRECTORIES) throw new AppError('VALIDATION', `An upload can hold at most ${MAX_PLAN_DIRECTORIES} folders`)
  // Why: one settings read instead of one per file; with executables allowed only the size cap applies, so the largest file decides.
  await assertUploadAllowed(lastSegment(largest.path), largest.size, false)
}

// ---------- Reservations (one transaction with the pointer) ----------

type Choice<T> = { perDrive: Map<string, number>; picked: T; pointer?: string /* new last-used Drive; omitted = unchanged */ }
type Reserved<T> = { picked: T; previousPointer: string | null; pointer: string | null /* what this plan stored; null = unchanged */ }

/** Locks the Drives, reads pointer and reservations, lets `choose` pick, then stores reservations and the pointer together (spec rule 6). */
async function reserveSpace<T>(
  placementId: string,
  user: UserRow,
  candidates: Candidate[],
  quotas: Map<string, Quota>,
  choose: (live: Candidate[], free: Map<string, number | null>, lastId: string | null) => Choice<T>,
): Promise<Reserved<T>> {
  const ids = candidates.map((d) => d.id).sort()
  return db.transaction(async (tx) => {
    // Why: row locks serialise plans on the same Drives so two parallel plans never count the same free bytes (sorted ids avoid deadlocks).
    const locked = await tx
      .select({ id: driveAccounts.id, quotaUsed: driveAccounts.quotaUsed })
      .from(driveAccounts)
      .where(and(inArray(driveAccounts.id, ids), eq(driveAccounts.status, 'active')))
      .orderBy(asc(driveAccounts.id))
      .for('update')
    const stored = new Map(locked.map((r) => [r.id, r.quotaUsed]))
    const live = candidates.filter((d) => stored.has(d.id))
    // Why: the larger of the stored and cached figures, so a lost cache bump or a lagging Google number never over-counts free space.
    const used = new Map(live.map((d) => [d.id, safeQuota(quotas.get(d.id), stored.get(d.id))]))
    const lastId = await readPointer(tx, user.id)
    const free = freeMap(live.map((d) => d.id), used, await reservedBytes(tx, live.map((d) => d.id)))
    const { perDrive, picked, pointer } = choose(live, free, lastId)
    const expiresAt = new Date(Date.now() + RESERVATION_TTL_MS)
    const rows = [...perDrive].filter(([, bytes]) => bytes > 0).map(([driveAccountId, bytes]) => ({ placementId, driveAccountId, userId: user.id, bytes, expiresAt }))
    if (rows.length > 0) await tx.insert(uploadReservations).values(rows)
    if (pointer) await writePointer(tx, user.id, pointer)
    return { picked, previousPointer: lastId, pointer: pointer ?? null }
  })
}

function safeQuota(cached: Quota | undefined, storedUsed: number | undefined): Quota {
  return { used: Math.max(cached?.used ?? 0, storedUsed ?? 0), total: cached?.total ?? null }
}

/** A plan that failed after reserving: give the space back and put the pointer back where it was. */
async function rollbackPlan(placementId: string, user: UserRow, reserved: Reserved<unknown>): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(uploadReservations).where(eq(uploadReservations.placementId, placementId))
    if (reserved.pointer === null) return
    // Only undo our own move: if a later plan already moved the pointer on, leave it alone.
    const stillOurs = and(eq(cacheEntries.key, rrKey(user.id)), eq(cacheEntries.value, reserved.pointer))
    if (reserved.previousPointer === null) await tx.delete(cacheEntries).where(stillOurs)
    else await tx.update(cacheEntries).set({ value: reserved.previousPointer }).where(stillOurs)
  })
}

function tooBig(free: Map<string, number | null>): AppError {
  return new AppError('UNPROCESSABLE', MSG.uploadTooBig(formatBytes(largestFree(free) ?? 0)))
}

// ---------- whole: one Drive, real folders ----------

type WholeTarget = { candidates: Candidate[]; root: Folder | null /* null = the chosen Drive's root */; movesPointer: boolean }

async function driveCandidate(driveAccountId: string): Promise<Candidate> {
  const [drive] = await db
    .select({ id: driveAccounts.id, label: driveAccounts.label, color: driveAccounts.color, rootFolderId: driveAccounts.rootFolderId })
    .from(driveAccounts)
    .where(eq(driveAccounts.id, driveAccountId))
    .limit(1)
  if (!drive) throw new AppError('NOT_FOUND', 'Drive not found')
  return drive
}

/** D3: when every file sits under one top-level folder that already exists at the root of exactly one pool Drive, keep the project there. */
async function existingProjectDrive(planFiles: PlanFile[], candidates: Candidate[]): Promise<Candidate | null> {
  const tops = new Set(planFiles.map((f) => (f.path.includes('/') ? f.path.split('/')[0] : '')))
  const [top] = [...tops]
  if (tops.size !== 1 || top === '') return null
  const rows = await db
    .selectDistinct({ driveId: files.driveAccountId })
    .from(files)
    .innerJoin(driveAccounts, and(eq(driveAccounts.id, files.driveAccountId), eq(files.parentProviderId, driveAccounts.rootFolderId)))
    .where(and(inArray(files.driveAccountId, candidates.map((d) => d.id)), eq(files.name, top), eq(files.isFolder, true), eq(files.trashed, false)))
  if (rows.length > 1) throw new AppError('VALIDATION', `A folder named "${top}" is on more than one Drive; choose the folder to upload into`)
  return rows.length === 1 ? (candidates.find((d) => d.id === rows[0].driveId) ?? null) : null
}

async function wholeTarget(user: UserRow, input: PlanInput): Promise<WholeTarget> {
  if (input.targetFolderId) {
    // D3: a chosen folder pins its own Drive, even one outside the pool; write access is checked here.
    const target = await loadFileForActor({ kind: 'user', user }, input.targetFolderId, 'write', { folder: true })
    return { candidates: [await driveCandidate(target.driveAccountId)], root: { id: target.id, providerFileId: target.providerFileId }, movesPointer: false }
  }
  const candidates = await poolCandidates(user)
  if (candidates.length === 0) throw new AppError('CONFLICT', MSG.uploadNoPool)
  const pinned = await existingProjectDrive(input.files, candidates)
  return pinned ? { candidates: [pinned], root: null, movesPointer: false } : { candidates, root: null, movesPointer: true }
}

async function planWhole(user: UserRow, input: PlanInput, placementId: string, totalBytes: number): Promise<{ assignments: UploadAssignment[]; driveCount: number }> {
  const target = await wholeTarget(user, input)
  const quotas = await quotasFor(target.candidates.map((d) => d.id))
  const reserved = await reserveSpace(placementId, user, target.candidates, quotas, (live, free, lastId) => {
    const picked = pickDrive(live, target.movesPointer ? lastId : null, totalBytes, free)
    if (!picked) throw tooBig(free)
    return { perDrive: new Map([[picked.id, totalBytes]]), picked, pointer: target.movesPointer ? picked.id : undefined }
  })
  const drive = reserved.picked
  try {
    const root = target.root ?? { id: null, providerFileId: drive.rootFolderId }
    const dirs = await realFolders(user, drive.id, root, directoriesOf(input.files.map((f) => f.path)))
    const assignments = input.files.map((f) => ({ path: f.path, driveAccountId: drive.id, driveLabel: drive.label, folderId: (dirs.get(parentDir(f.path)) ?? root).id }))
    return { assignments, driveCount: 1 }
  } catch (err) {
    await rollbackPlan(placementId, user, reserved)
    throw err
  }
}

// ---------- spread: a Drive per file, custom folders ----------

/** Round robin per file: the pointer advances on every file and earlier picks use up free space. */
function spreadChoice(planFiles: PlanFile[]) {
  return (live: Candidate[], free: Map<string, number | null>, lastId: string | null): Choice<Candidate[]> => {
    const picked: Candidate[] = []
    const perDrive = new Map<string, number>()
    let last = lastId
    for (const file of planFiles) {
      const drive = pickDrive(live, last, file.size, free)
      if (!drive) throw tooBig(free)
      const left = free.get(drive.id)
      if (left !== null && left !== undefined) free.set(drive.id, left - file.size)
      perDrive.set(drive.id, (perDrive.get(drive.id) ?? 0) + file.size)
      picked.push(drive)
      last = drive.id
    }
    return { perDrive, picked, pointer: last ?? undefined }
  }
}

async function spreadAssignments(user: UserRow, customFolderId: string, planFiles: PlanFile[], picks: Candidate[]): Promise<UploadAssignment[]> {
  const subfolders = await customSubfolders(user, customFolderId, directoriesOf(planFiles.map((f) => f.path)))
  const customOf = (path: string) => subfolders.get(parentDir(path)) ?? customFolderId
  const needs = new Map<string, PartNeed>()
  planFiles.forEach((f, i) => needs.set(`${customOf(f.path)}:${picks[i].id}`, { dir: parentDir(f.path), custom: customOf(f.path), driveId: picks[i].id }))
  const parts = await partFolders(user, [...needs.values()])
  return planFiles.map((f, i) => ({ path: f.path, driveAccountId: picks[i].id, driveLabel: picks[i].label, folderId: parts.get(`${customOf(f.path)}:${picks[i].id}`) ?? null }))
}

async function planSpread(user: UserRow, input: PlanInput, placementId: string): Promise<{ assignments: UploadAssignment[]; driveCount: number }> {
  const customFolderId = input.customFolderId ?? ''
  await loadCustomFolder(user, customFolderId) // 404 unless the caller's (or owner)
  const candidates = await poolCandidates(user)
  if (candidates.length === 0) throw new AppError('CONFLICT', MSG.uploadNoPool)
  const quotas = await quotasFor(candidates.map((d) => d.id))
  const reserved = await reserveSpace(placementId, user, candidates, quotas, spreadChoice(input.files))
  try {
    const assignments = await spreadAssignments(user, customFolderId, input.files, reserved.picked)
    return { assignments, driveCount: new Set(reserved.picked.map((d) => d.id)).size }
  } catch (err) {
    await rollbackPlan(placementId, user, reserved)
    throw err
  }
}

export async function planUpload(user: UserRow, input: PlanInput): Promise<UploadPlan> {
  await validatePlan(input)
  const placementId = randomUUID()
  const totalBytes = input.files.reduce((sum, f) => sum + f.size, 0)
  const { assignments, driveCount } = input.mode === 'whole' ? await planWhole(user, input, placementId, totalBytes) : await planSpread(user, input, placementId)
  await writeAudit('upload.plan', `${placementId} mode=${input.mode} files=${input.files.length} drives=${driveCount}`, user.id)
  return { placementId, mode: input.mode, totalBytes, assignments }
}
