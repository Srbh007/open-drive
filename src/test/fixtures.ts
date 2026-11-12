// Purpose: seed data for service tests — users, two Drives and a small folder tree with media files.
import { apiKeys, driveAccounts, files, userDriveAccess, users } from '@/server/db/schema'
import type { TestDb } from './db'

export type Seed = Awaited<ReturnType<typeof seed>>

type FileOpts = Partial<typeof files.$inferInsert> & { name: string; providerFileId: string; parentProviderId: string | null }

export async function seed(db: TestDb) {
  const [owner, viewer, editor] = await db
    .insert(users)
    .values([
      { googleSub: 'g-owner', email: 'owner@example.com', name: 'Owner', status: 'approved', role: 'owner' },
      { googleSub: 'g-viewer', email: 'viewer@example.com', name: 'Viewer', status: 'approved', role: 'viewer' },
      { googleSub: 'g-editor', email: 'editor@example.com', name: 'Editor', status: 'approved', role: 'editor' },
    ])
    .returning()

  const [driveA, driveB] = await db
    .insert(driveAccounts)
    .values([
      { googleSub: 'd-a', email: 'a@example.com', label: 'Marketing', color: 'drive-1', rootFolderId: 'rootA', refreshTokenEnc: 'x' },
      { googleSub: 'd-b', email: 'b@example.com', label: 'Finance', color: 'drive-2', rootFolderId: 'rootB', refreshTokenEnc: 'x' },
    ])
    .returning()

  await db.insert(userDriveAccess).values([
    { userId: viewer.id, driveAccountId: driveA.id, canEdit: false },
    { userId: editor.id, driveAccountId: driveA.id, canEdit: true },
  ])

  const add = async (driveId: string, opts: FileOpts) => {
    const [row] = await db
      .insert(files)
      .values({ driveAccountId: driveId, mimeType: 'application/octet-stream', size: 0, modifiedAt: new Date('2026-11-01T10:00:00Z'), version: '1', ...opts })
      .returning()
    return row
  }
  const folder = (driveId: string, name: string, providerFileId: string, parent: string) =>
    add(driveId, { name, providerFileId, parentProviderId: parent, isFolder: true, mimeType: 'application/vnd.google-apps.folder' })

  // Drive A: /Social Content/{Ready/{Reels}, Inbox}  and  /Private
  const social = await folder(driveA.id, 'Social Content', 'gSocial', 'rootA')
  const ready = await folder(driveA.id, 'Ready', 'gReady', 'gSocial')
  const reels = await folder(driveA.id, 'Reels', 'gReels', 'gReady')
  const inbox = await folder(driveA.id, 'Inbox', 'gInbox', 'gSocial')
  const privateFolder = await folder(driveA.id, 'Private', 'gPrivate', 'rootA')

  const video = await add(driveA.id, {
    name: 'P-0142_ig_1.mp4', providerFileId: 'gVideo', parentProviderId: 'gReady', mimeType: 'video/mp4', size: 86_822_912,
    width: 1080, height: 1920, durationMs: 31_500, checksumSha256: 'ab'.repeat(32), checksumMd5: 'cd'.repeat(16), postId: 'P-0142',
    hasThumbnail: true, modifiedAt: new Date('2026-11-05T10:00:00Z'), createdAt: new Date('2026-11-05T09:00:00Z'),
  })
  const image = await add(driveA.id, { name: 'banner.jpg', providerFileId: 'gImage', parentProviderId: 'gReady', mimeType: 'image/jpeg', size: 441_000, width: 1200, height: 628, modifiedAt: new Date('2026-11-04T10:00:00Z') })
  const nested = await add(driveA.id, { name: 'reel.mov', providerFileId: 'gNested', parentProviderId: 'gReels', mimeType: 'video/quicktime', size: 1000, modifiedAt: new Date('2026-11-06T10:00:00Z') })
  const secret = await add(driveA.id, { name: 'salaries.xlsx', providerFileId: 'gSecret', parentProviderId: 'gPrivate', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 5000 })
  const sheet = await add(driveA.id, { name: 'Plan', providerFileId: 'gSheet', parentProviderId: 'gInbox', mimeType: 'application/vnd.google-apps.spreadsheet' })
  const financeFile = await add(driveB.id, { name: 'ledger.csv', providerFileId: 'gLedger', parentProviderId: 'rootB', mimeType: 'text/csv', size: 300 })

  return { owner, viewer, editor, driveA, driveB, social, ready, reels, inbox, privateFolder, video, image, nested, secret, sheet, financeFile }
}

export async function insertKey(db: TestDb, opts: Partial<typeof apiKeys.$inferInsert> & { folderIds: string[] }) {
  const [row] = await db
    .insert(apiKeys)
    .values({ name: 'EG Automation', prefix: Math.random().toString(36).slice(2, 10).padEnd(8, '0'), secretHash: 'h', scopes: ['files:read', 'links:create'], ...opts })
    .returning()
  return row
}
