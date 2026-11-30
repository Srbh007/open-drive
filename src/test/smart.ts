// Purpose: test helpers for OD-137 smart storage — extra Drives, file rows and a fake Google folder creator.
import { driveAccounts, files } from '@/server/db/schema'
import type { TestDb } from './db'

let counter = 0

/** A pool Drive; pass createdAt so round-robin order is deterministic. */
export async function addDrive(db: TestDb, label: string, opts: Partial<typeof driveAccounts.$inferInsert> = {}) {
  counter += 1
  const [row] = await db
    .insert(driveAccounts)
    .values({ googleSub: `d-x-${counter}-${label}`, email: `x${counter}@example.com`, label, color: 'drive-3', rootFolderId: `root-x-${counter}`, refreshTokenEnc: 'x', ...opts })
    .returning()
  return row
}

export async function addFile(db: TestDb, driveId: string, opts: Partial<typeof files.$inferInsert> & { name: string; parentProviderId: string | null }) {
  counter += 1
  const [row] = await db
    .insert(files)
    .values({ driveAccountId: driveId, providerFileId: `pf-${counter}`, mimeType: 'application/octet-stream', size: 0, modifiedAt: new Date('2026-11-01T10:00:00Z'), version: '1', ...opts })
    .returning()
  return row
}

/** Fake of file-ops createFolderIn: inserts a real folder row in the test database and returns a FileItem-like object. */
export function fakeCreateFolder(getDb: () => TestDb) {
  return async (driveId: string, parentProviderId: string, name: string) => {
    const row = await addFile(getDb(), driveId, { name, parentProviderId, isFolder: true, mimeType: 'application/vnd.google-apps.folder' })
    return { id: row.id, name: row.name, providerFileId: row.providerFileId }
  }
}
