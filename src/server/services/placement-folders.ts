// Purpose: folder work for upload plans (OD-137) — path helpers, real folders for whole uploads, custom subfolders and parts for spread ones.
import 'server-only'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/server/db'
import { files } from '@/server/db/schema'
import { AppError } from '@/server/api/errors'
import type { UserRow } from '@/server/api/actor'
import { createFolderIn, trashFiles } from '@/server/services/file-ops'
import { ensureCustomFolderPart, ensureCustomSubfolder } from '@/server/services/custom-folders'
import { log } from '@/server/log'

/** Folder creations run a few at a time: gentle on Google's rate limit and the instance's small connection pool (max 5). */
const FOLDER_CONCURRENCY = 2

/** A real folder: files.id (null = Drive root) and its Google id. */
export type Folder = { id: string | null; providerFileId: string }

export const parentDir = (path: string) => path.split('/').slice(0, -1).join('/')
export const lastSegment = (path: string) => path.split('/').pop() ?? path
export const depthOf = (dir: string) => (dir === '' ? 0 : dir.split('/').length)

/** "a/b/c.txt" → ["a", "a/b"]; every directory once, parents before children. */
export function directoriesOf(paths: string[]): string[] {
  const dirs = new Set<string>()
  for (const path of paths) {
    const parts = path.split('/').slice(0, -1)
    for (let i = 1; i <= parts.length; i++) dirs.add(parts.slice(0, i).join('/'))
  }
  return [...dirs].sort((a, b) => depthOf(a) - depthOf(b))
}

/** Groups directories by depth, shallowest first. */
function byDepth(dirs: string[]): string[][] {
  const levels = new Map<number, string[]>()
  for (const dir of dirs) levels.set(depthOf(dir), [...(levels.get(depthOf(dir)) ?? []), dir])
  return [...levels.keys()].sort((a, b) => a - b).map((d) => levels.get(d) ?? [])
}

/** Runs `work` over items a few at a time. */
export async function inChunks<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  for (let i = 0; i < items.length; i += FOLDER_CONCURRENCY) out.push(...(await Promise.all(items.slice(i, i + FOLDER_CONCURRENCY).map(work))))
  return out
}

const folderKey = (parentProviderId: string, name: string) => `${parentProviderId}/${name}`

/** Existing same-name child folders for a whole depth level, in one query. */
async function existingChildren(driveId: string, wanted: { parent: string; name: string }[]): Promise<Map<string, Folder>> {
  if (wanted.length === 0) return new Map()
  const rows = await db
    .select({ id: files.id, providerFileId: files.providerFileId, parent: files.parentProviderId, name: files.name })
    .from(files)
    .where(
      and(
        eq(files.driveAccountId, driveId),
        inArray(files.parentProviderId, [...new Set(wanted.map((w) => w.parent))]),
        inArray(files.name, [...new Set(wanted.map((w) => w.name))]),
        eq(files.isFolder, true),
        eq(files.trashed, false),
      ),
    )
  const out = new Map<string, Folder>()
  for (const r of rows) {
    if (r.parent && !out.has(folderKey(r.parent, r.name))) out.set(folderKey(r.parent, r.name), { id: r.id, providerFileId: r.providerFileId })
  }
  return out
}

/**
 * Creates one real folder with no lock or transaction held (each would pin a pooled connection while the index write
 * needs another). Two parallel plans may both create it: each then keeps the oldest same-name folder and trashes
 * its own newer copy, so both end up using the same folder.
 */
async function createFolderOnce(user: UserRow, driveId: string, parentProviderId: string, name: string): Promise<Folder> {
  const item = await createFolderIn(driveId, parentProviderId, name, user.id)
  const same = await db
    .select({ id: files.id, providerFileId: files.providerFileId })
    .from(files)
    .where(and(eq(files.driveAccountId, driveId), eq(files.parentProviderId, parentProviderId), sql`lower(${files.name}) = ${name.toLowerCase()}`, eq(files.isFolder, true), eq(files.trashed, false)))
    .orderBy(asc(files.createdAt), asc(files.id))
  const kept = same.at(0)
  if (!kept) throw new AppError('INTERNAL', 'New folder missing from the index')
  if (kept.id !== item.id) {
    try {
      await trashFiles(user, [item.id])
    } catch (err) {
      // Why: an extra empty folder is harmless; the plan must not fail over it.
      log.warn('Trashing a duplicate upload folder failed', { folderId: item.id, err: err instanceof Error ? err.message : String(err) })
    }
  }
  return kept
}

/** Real folders for every directory, parents first: one lookup query per depth level, then creates for the missing ones. */
export async function realFolders(user: UserRow, driveId: string, root: Folder, dirs: string[]): Promise<Map<string, Folder>> {
  const out = new Map<string, Folder>()
  const created = new Set<string>()
  for (const level of byDepth(dirs)) {
    const parentOf = (dir: string) => out.get(parentDir(dir)) ?? root
    // A folder made earlier in this request has no children yet, so it is not looked up.
    const lookup = level.filter((dir) => !created.has(parentDir(dir))).map((dir) => ({ parent: parentOf(dir).providerFileId, name: lastSegment(dir) }))
    const found = await existingChildren(driveId, lookup)
    const missing: string[] = []
    for (const dir of level) {
      const hit = created.has(parentDir(dir)) ? undefined : found.get(folderKey(parentOf(dir).providerFileId, lastSegment(dir)))
      if (hit) out.set(dir, hit)
      else missing.push(dir)
    }
    const made = await inChunks(missing, (dir) => createFolderOnce(user, driveId, parentOf(dir).providerFileId, lastSegment(dir)))
    missing.forEach((dir, i) => {
      out.set(dir, made[i])
      created.add(dir)
    })
  }
  return out
}

/** Custom subfolder id for every directory (DB only, find-or-create), parents first. */
export async function customSubfolders(user: UserRow, customFolderId: string, dirs: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const level of byDepth(dirs)) {
    const made = await inChunks(level, (dir) => ensureCustomSubfolder(user, out.get(parentDir(dir)) ?? customFolderId, lastSegment(dir)))
    level.forEach((dir, i) => out.set(dir, made[i].id))
  }
  return out
}

export type PartNeed = { dir: string; custom: string; driveId: string }

/**
 * Part folders for each (custom folder, Drive) pair. Drives are independent, so they run in parallel; on one Drive the
 * parts go parents first and one at a time, because a subfolder's part is made inside its parent's part.
 */
export async function partFolders(user: UserRow, needs: PartNeed[]): Promise<Map<string, string>> {
  const perDrive = new Map<string, PartNeed[]>()
  for (const n of needs) perDrive.set(n.driveId, [...(perDrive.get(n.driveId) ?? []), n])
  const out = new Map<string, string>()
  await inChunks([...perDrive], async ([driveId, list]) => {
    for (const { custom } of [...list].sort((a, b) => depthOf(a.dir) - depthOf(b.dir))) {
      out.set(`${custom}:${driveId}`, (await ensureCustomFolderPart(user, custom, driveId)).id)
    }
  })
  return out
}
