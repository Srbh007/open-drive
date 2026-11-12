// Purpose: the single place that decides whether an actor may read or change a Drive, file or folder
// (whole-Drive grants, per-folder grants for people — prd F3/F24 — and folder scope for API keys).
import 'server-only';
import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/server/db';
import { driveAccounts, files, userDriveAccess, userFolderAccess } from '@/server/db/schema';
import { AppError } from '@/server/api/errors';
import type { Actor, UserRow } from '@/server/api/actor';
import { ancestorsOf, descendantFolderIdsSql, isWithinFolders } from '@/server/folder-scope';
import { requestMemo } from '@/server/request-cache';

export type FileRow = typeof files.$inferSelect;
export type Need = 'read' | 'write';

export type FolderGrant = { folderId: string; driveId: string; providerFileId: string; canEdit: boolean };
/** What a user may reach. `all` = owner/admin. `drives` = whole Drives (id → can edit). `folders` = folder grants. */
export type UserScope = { all: boolean; drives: Map<string, boolean>; folders: FolderGrant[] };

function isManager(user: UserRow): boolean {
  return user.role === 'owner' || user.role === 'admin';
}

/** The user's grants, loaded once per API request (request cache); edit rights are capped by role. */
export function userScope(user: UserRow): Promise<UserScope> {
  return requestMemo(`scope:${user.id}`, () => loadScope(user));
}

async function loadScope(user: UserRow): Promise<UserScope> {
  if (isManager(user)) return { all: true, drives: new Map(), folders: [] };
  const canEditRole = user.role === 'editor';
  const [driveRows, folderRows] = await Promise.all([
    db.select({ driveId: userDriveAccess.driveAccountId, canEdit: userDriveAccess.canEdit }).from(userDriveAccess).where(eq(userDriveAccess.userId, user.id)),
    db
      .select({ folderId: userFolderAccess.folderId, canEdit: userFolderAccess.canEdit, driveId: files.driveAccountId, providerFileId: files.providerFileId })
      .from(userFolderAccess)
      .innerJoin(files, and(eq(files.id, userFolderAccess.folderId), eq(files.trashed, false), eq(files.isFolder, true)))
      .where(eq(userFolderAccess.userId, user.id)),
  ]);
  return {
    all: false,
    drives: new Map(driveRows.map((r) => [r.driveId, canEditRole && r.canEdit])),
    folders: folderRows.map((r) => ({ ...r, canEdit: canEditRole && r.canEdit })),
  };
}

/** Whole-Drive access for Drive-level actions (Drive root, new top-level folder, uploads to the root). */
export async function assertDriveAccess(user: UserRow, driveAccountId: string, need: Need = 'read'): Promise<void> {
  if (isManager(user)) return;
  if (need === 'write' && user.role === 'viewer') throw new AppError('FORBIDDEN', 'Edit rights required');
  const scope = await userScope(user);
  const canEdit = scope.drives.get(driveAccountId);
  if (canEdit === undefined) throw new AppError('FORBIDDEN', 'No access to this Drive');
  if (need === 'write' && !canEdit) throw new AppError('FORBIDDEN', 'Edit rights required');
}

/**
 * The user's right on one row: 'write', 'read' or null. A row is covered by a folder grant when the
 * granted folder is the row itself or one of its ancestors (same Drive).
 */
export async function rightOnRow(scope: UserScope, row: Pick<FileRow, 'id' | 'driveAccountId' | 'parentProviderId'>): Promise<Need | null> {
  if (scope.all) return 'write';
  const driveRight = scope.drives.get(row.driveAccountId);
  if (driveRight === true) return 'write';
  const grants = scope.folders.filter((g) => g.driveId === row.driveAccountId);
  let right: Need | null = driveRight === false ? 'read' : null;
  if (grants.length === 0) return right;
  const covering = new Set([row.id, ...(await ancestorsOf(row.driveAccountId, row.parentProviderId)).map((a) => a.id)]);
  for (const g of grants) {
    if (!covering.has(g.folderId)) continue;
    if (g.canEdit) return 'write';
    right = 'read';
  }
  return right;
}

export async function assertRowAccess(user: UserRow, row: FileRow, need: Need, scope?: UserScope): Promise<void> {
  const right = await rightOnRow(scope ?? (await userScope(user)), row);
  if (!right) throw new AppError('FORBIDDEN', 'No access to this file or folder');
  if (need === 'write' && right !== 'write') throw new AppError('FORBIDDEN', 'Edit rights required');
}

/** Drive ids the user can see at all: whole-Drive grants plus Drives holding a folder grant. */
export async function accessibleDriveIds(user: UserRow): Promise<string[]> {
  const scope = await userScope(user);
  if (scope.all) return (await db.select({ id: driveAccounts.id }).from(driveAccounts)).map((r) => r.id);
  return [...new Set([...scope.drives.keys(), ...scope.folders.map((g) => g.driveId)])];
}

/**
 * SQL filter for "files this user may see" (search, gallery, favorites, recent). Whole Drives by id;
 * folder grants as the granted folder itself plus anything whose parent is inside it.
 */
export function visibleFilesSql(scope: UserScope): SQL | undefined {
  if (scope.all) return undefined;
  const parts: SQL[] = [];
  if (scope.drives.size > 0) parts.push(inArray(files.driveAccountId, [...scope.drives.keys()]));
  for (const g of scope.folders) {
    parts.push(
      sql`(${files.driveAccountId} = ${g.driveId} and (${files.id} = ${g.folderId} or ${files.parentProviderId} in ${descendantFolderIdsSql(g.driveId, g.providerFileId)}))`,
    );
  }
  return parts.length > 0 ? or(...parts) : sql`false`;
}

/**
 * Loads a file or folder by public id and authorises it against the real row,
 * so a guessed or foreign id can never reach data (IDOR-safe).
 */
export async function loadFileForActor(
  actor: Actor,
  fileId: string,
  need: Need,
  opts: { folder?: boolean } = {},
): Promise<FileRow> {
  const [row] = await db
    .select({ file: files, driveStatus: driveAccounts.status })
    .from(files)
    .innerJoin(driveAccounts, eq(files.driveAccountId, driveAccounts.id))
    .where(and(eq(files.id, fileId), eq(files.trashed, false)))
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND', opts.folder ? 'Folder not found' : 'File not found');
  if (opts.folder === true && !row.file.isFolder) throw new AppError('NOT_FOUND', 'Folder not found');
  if (opts.folder === false && row.file.isFolder) throw new AppError('UNPROCESSABLE', 'This is a folder, not a file');

  if (actor.kind === 'user') {
    if (need === 'write' && actor.user.role === 'viewer') throw new AppError('FORBIDDEN', 'Edit rights required');
    await assertRowAccess(actor.user, row.file, need);
  } else if (!(await isWithinFolders(row.file, actor.key.folderIds))) {
    throw new AppError('FORBIDDEN', 'This API key cannot reach this folder');
  }
  if (need === 'write' && row.driveStatus !== 'active') throw new AppError('CONFLICT', 'This Drive needs to be reconnected');
  return row.file;
}
