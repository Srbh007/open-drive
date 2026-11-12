// Purpose: load the file behind a verified public token, checking it still exists and its Drive is connected.
import 'server-only'
import { and, eq } from 'drizzle-orm'
import { db } from '@/server/db'
import { driveAccounts, files } from '@/server/db/schema'
import { AppError, type ErrorCode } from '@/server/api/errors'
import type { FileRow } from '@/server/access'

/** `missing` decides the error for a deleted/trashed file (signed links answer 403 like an expired link). */
export async function loadPublicFile(fileId: string, missing: ErrorCode = 'NOT_FOUND'): Promise<FileRow> {
  const [row] = await db
    .select({ file: files, driveStatus: driveAccounts.status })
    .from(files)
    .innerJoin(driveAccounts, eq(files.driveAccountId, driveAccounts.id))
    .where(and(eq(files.id, fileId), eq(files.trashed, false)))
    .limit(1)
  if (!row) throw new AppError(missing, missing === 'FORBIDDEN' ? 'This download link is invalid or has expired' : 'File not found')
  if (row.driveStatus !== 'active') throw new AppError('UNAVAILABLE', 'This file is temporarily unavailable', undefined, { 'Retry-After': '300' })
  return row.file
}
