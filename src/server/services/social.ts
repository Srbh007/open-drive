// Purpose: one-click Social Content folder convention for EG Automation (prd F20).
import 'server-only'
import { and, eq } from 'drizzle-orm'
import { db } from '@/server/db'
import { files } from '@/server/db/schema'
import type { UserRow } from '@/server/api/actor'
import { loadFileForActor } from '@/server/access'
import { createFolderIn } from '@/server/services/file-ops'
import { toFileItems } from '@/server/services/items'

export const SOCIAL_FOLDERS = ['Inbox', 'Ready', 'Published', 'AI Generated'] as const

/** Creates the missing sub-folders only, so running it twice is harmless. */
export async function setupSocialFolders(user: UserRow, parentId: string) {
  const parent = await loadFileForActor({ kind: 'user', user }, parentId, 'write', { folder: true })
  const existing = await db
    .select()
    .from(files)
    .where(and(eq(files.driveAccountId, parent.driveAccountId), eq(files.parentProviderId, parent.providerFileId), eq(files.isFolder, true), eq(files.trashed, false)))
  const byName = new Map(existing.map((f) => [f.name, f]))
  const result = []
  for (const name of SOCIAL_FOLDERS) {
    const found = byName.get(name)
    result.push(found ? (await toFileItems([found]))[0] : await createFolderIn(parent.driveAccountId, parent.providerFileId, name, user.id))
  }
  return result
}
