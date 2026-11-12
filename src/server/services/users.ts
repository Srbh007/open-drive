// Purpose: team administration — approve, suspend, set roles and per-user Drive access (prd F1, F3).
import 'server-only';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { driveAccounts, files, userDriveAccess, userFolderAccess, users } from '@/server/db/schema';
import { toApiFolder } from '@/server/services/api-files';
import { AppError } from '@/server/api/errors';
import type { UserRow } from '@/server/api/actor';
import { writeAudit } from '@/server/audit';

export const UpdateUserSchema = z
  .object({
    status: z.enum(['pending', 'approved', 'suspended']).optional(),
    role: z.enum(['viewer', 'editor', 'admin']).optional(), // "owner" can never be granted through the API
  })
  .refine((v) => v.status || v.role, 'Nothing to update');

export const DriveAccessListSchema = z.array(
  z.object({ driveAccountId: z.string().uuid(), canSee: z.boolean(), canEdit: z.boolean() }),
);

export function toPublicUser(u: UserRow) {
  return { id: u.id, email: u.email, name: u.name, image: u.image, role: u.role, status: u.status, createdAt: u.createdAt, approvedAt: u.approvedAt };
}

export async function listUsers() {
  const rows = await db.select().from(users).orderBy(asc(users.createdAt));
  return rows.map(toPublicUser);
}

// Guards: nobody edits themselves or the owner; only the owner edits admins.
export async function updateUser(actor: UserRow, targetId: string, input: z.infer<typeof UpdateUserSchema>) {
  if (actor.id === targetId) throw new AppError('FORBIDDEN', 'You cannot change your own role or status');
  const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
  if (!target) throw new AppError('NOT_FOUND', 'User not found');
  if (target.role === 'owner') throw new AppError('FORBIDDEN', 'The owner cannot be changed');
  if ((target.role === 'admin' || input.role === 'admin') && actor.role !== 'owner') {
    throw new AppError('FORBIDDEN', 'Only the owner can manage admins');
  }

  const updates: Partial<typeof users.$inferInsert> = {};
  if (input.role) updates.role = input.role;
  if (input.status) {
    updates.status = input.status;
    if (input.status === 'approved' && target.status !== 'approved') {
      updates.approvedBy = actor.id;
      updates.approvedAt = new Date();
    }
  }
  const [updated] = await db.update(users).set(updates).where(eq(users.id, targetId)).returning();
  await writeAudit(input.status === 'approved' ? 'user.approve' : 'user.update', targetId, actor.id);
  return toPublicUser(updated);
}

export async function getDriveAccess(userId: string) {
  const drives = await db.select({ id: driveAccounts.id, label: driveAccounts.label, email: driveAccounts.email }).from(driveAccounts);
  const access = await db.select().from(userDriveAccess).where(eq(userDriveAccess.userId, userId));
  return drives.map((d) => {
    const a = access.find((x) => x.driveAccountId === d.id);
    return { driveAccountId: d.id, label: d.label, email: d.email, canSee: Boolean(a), canEdit: a?.canEdit ?? false };
  });
}

/** Replaces the user's Drive list in one transaction so a failure never leaves partial access. */
export async function setDriveAccess(actorId: string, userId: string, list: z.infer<typeof DriveAccessListSchema>) {
  const [target] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
  if (!target) throw new AppError('NOT_FOUND', 'User not found');
  await db.transaction(async (tx) => {
    await tx.delete(userDriveAccess).where(eq(userDriveAccess.userId, userId));
    const rows = list.filter((a) => a.canSee).map((a) => ({ userId, driveAccountId: a.driveAccountId, canEdit: a.canEdit }));
    if (rows.length > 0) await tx.insert(userDriveAccess).values(rows);
  });
  await writeAudit('user.drive_access', userId, actorId);
  return getDriveAccess(userId);
}

export const FolderAccessListSchema = z
  .array(z.object({ folderId: z.string().uuid(), canEdit: z.boolean() }))
  .max(200)
  .refine((list) => new Set(list.map((g) => g.folderId)).size === list.length, 'Each folder may appear once')

/** A member's folder grants with names, paths and Drive labels for the Team screen (prd F24). */
export async function getFolderAccess(userId: string) {
  const rows = await db
    .select({ grant: userFolderAccess, folder: files, driveLabel: driveAccounts.label })
    .from(userFolderAccess)
    .innerJoin(files, eq(files.id, userFolderAccess.folderId))
    .innerJoin(driveAccounts, eq(driveAccounts.id, files.driveAccountId))
    .where(eq(userFolderAccess.userId, userId))
  const result = []
  for (const r of rows) {
    const folder = await toApiFolder(r.folder)
    result.push({ folderId: r.folder.id, name: r.folder.name, path: folder.path, driveId: r.folder.driveAccountId, driveLabel: r.driveLabel, canEdit: r.grant.canEdit, trashed: r.folder.trashed })
  }
  return result.sort((a, b) => `${a.driveLabel}${a.path}`.localeCompare(`${b.driveLabel}${b.path}`))
}

/** Replaces a member's folder grants in one transaction; only real, untrashed folders can be granted. */
export async function setFolderAccess(actorId: string, userId: string, list: z.infer<typeof FolderAccessListSchema>) {
  const [target] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1)
  if (!target) throw new AppError('NOT_FOUND', 'User not found')
  if (list.length > 0) {
    // New grants need a live folder; an existing grant on a folder that was trashed later may be kept.
    const existing = new Set((await db.select({ id: userFolderAccess.folderId }).from(userFolderAccess).where(eq(userFolderAccess.userId, userId))).map((r) => r.id))
    const ids = list.map((g) => g.folderId)
    const found = await db.select({ id: files.id, trashed: files.trashed }).from(files).where(and(inArray(files.id, ids), eq(files.isFolder, true)))
    const ok = found.filter((f) => !f.trashed || existing.has(f.id))
    if (ok.length !== ids.length) throw new AppError('UNPROCESSABLE', 'Every grant must point to an existing folder')
  }
  await db.transaction(async (tx) => {
    await tx.delete(userFolderAccess).where(eq(userFolderAccess.userId, userId))
    if (list.length > 0) await tx.insert(userFolderAccess).values(list.map((g) => ({ userId, folderId: g.folderId, canEdit: g.canEdit, grantedBy: actorId })))
  })
  await writeAudit('user.folder_access', `${userId}:${list.map((g) => `${g.folderId}${g.canEdit ? '+edit' : ''}`).join(',')}`, actorId)
  return getFolderAccess(userId)
}
