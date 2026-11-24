// Purpose: people administration — approve, suspend, set roles and Drive/folder grants (docs/spec-v3-access.md §5).
// The owner manages everyone; an admin manages only members of the teams they lead, on Drives they manage.
import 'server-only';
import { and, asc, eq, inArray, notInArray, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { driveAccounts, files, teamMembers, teams, userCredentials, userDriveAccess, userFolderAccess, users } from '@/server/db/schema';
import { toApiFolder } from '@/server/services/api-files';
import { AppError } from '@/server/api/errors';
import type { UserRow } from '@/server/api/actor';
import { forgetUser } from '@/server/user-cache';
import { ledUserIds, manageableDriveIds } from '@/server/access';
import { leadsAnyTeam, teamsOfUsers } from '@/server/services/teams';
import { writeAudit } from '@/server/audit';
import { recentGoogleSignIn, type SessionSignIn } from '@/server/services/auth-credentials';

export const UpdateUserSchema = z
  .object({
    status: z.enum(['pending', 'approved', 'suspended']).optional(),
    role: z.enum(['user', 'admin']).optional(), // "owner" can never be granted through the API
  })
  .refine((v) => v.status || v.role, 'Nothing to update');

export const DriveAccessListSchema = z
  .array(z.object({ driveAccountId: z.string().uuid(), canSee: z.boolean(), canEdit: z.boolean() }))
  .max(500)
  .refine((list) => new Set(list.map((a) => a.driveAccountId)).size === list.length, 'Each Drive may appear once');

export function toPublicUser(u: UserRow, teamList: { id: string; name: string }[] = []) {
  return { id: u.id, email: u.email, name: u.name, image: u.image, role: u.role, status: u.status, createdAt: u.createdAt, approvedAt: u.approvedAt, teams: teamList };
}

/**
 * `/me`: the public user plus whether a password is set (Settings shows "set" or "change") and whether this
 * session signed in with Google in the last 15 minutes (then Settings asks for no current password; D4).
 */
export async function currentUser(u: UserRow, signIn?: SessionSignIn) {
  // Independent lookups run side by side: one database round trip instead of two.
  const [[cred], teamMap] = await Promise.all([
    db.select({ id: userCredentials.userId }).from(userCredentials).where(eq(userCredentials.userId, u.id)).limit(1),
    teamsOfUsers([u.id]),
  ]);
  const teamList = teamMap.get(u.id) ?? [];
  return { ...toPublicUser(u, teamList), hasPassword: Boolean(cred), signedInWithGoogle: recentGoogleSignIn(signIn) };
}

/**
 * Owner and admins only; an admin may act on a member of a team they lead (never on admins or the owner).
 * Exported so a password reset (auth-credentials.ts) follows exactly the same rule.
 */
export async function assertManages(actor: UserRow, targetId: string): Promise<UserRow> {
  if (actor.id === targetId) throw new AppError('FORBIDDEN', 'You cannot change your own access');
  const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
  if (!target) throw new AppError('NOT_FOUND', 'User not found');
  if (target.role === 'owner') throw new AppError('FORBIDDEN', 'The owner cannot be changed');
  if (actor.role === 'owner') return target;
  if (actor.role !== 'admin' || !(await ledUserIds(actor)).has(targetId)) throw new AppError('FORBIDDEN', 'This person is not in your team');
  return target;
}

/** Owner: everyone. Admin: members of their teams plus new sign-ups who are in no team yet (so they can add them). */
export async function listUsers(actor: UserRow) {
  let rows: UserRow[];
  if (actor.role === 'owner') {
    rows = await db.select().from(users).orderBy(asc(users.createdAt));
  } else {
    const led = [...(await ledUserIds(actor))];
    const inAnyTeam = db.select({ id: teamMembers.userId }).from(teamMembers);
    rows = await db
      .select()
      .from(users)
      .where(or(led.length > 0 ? inArray(users.id, led) : undefined, and(eq(users.status, 'pending'), eq(users.role, 'user'), notInArray(users.id, inAnyTeam))))
      .orderBy(asc(users.createdAt));
  }
  const teamMap = await teamsOfUsers(rows.map((r) => r.id));
  return rows.map((u) => toPublicUser(u, teamMap.get(u.id) ?? []));
}

// Guards: nobody edits themselves or the owner; roles only by the owner; an admin who leads teams keeps the role.
export async function updateUser(actor: UserRow, targetId: string, input: z.infer<typeof UpdateUserSchema>) {
  const target = await assertManages(actor, targetId);
  if (input.role && actor.role !== 'owner') throw new AppError('FORBIDDEN', 'Only the owner can change roles');
  if (input.role === 'user' && target.role === 'admin' && (await leadsAnyTeam(target.id))) {
    throw new AppError('CONFLICT', "Reassign this admin's teams first");
  }
  if (target.role === 'admin' && actor.role !== 'owner') throw new AppError('FORBIDDEN', 'Only the owner can manage admins');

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
  forgetUser(targetId);
  if (input.role) {
    // A member promoted to admin leaves their team admins' reach: clear those admins' cached access too.
    const leads = await db.select({ adminId: teams.adminId }).from(teamMembers).innerJoin(teams, eq(teams.id, teamMembers.teamId)).where(eq(teamMembers.userId, targetId));
    for (const l of leads) forgetUser(l.adminId);
  }
  await writeAudit(input.status === 'approved' ? 'user.approve' : input.role ? 'user.role' : 'user.update', targetId, actor.id);
  return toPublicUser(updated, (await teamsOfUsers([targetId])).get(targetId) ?? []);
}

/** Drive ids the actor may hand out; 'all' for the owner. */
async function grantableDrives(actor: UserRow): Promise<string[] | 'all'> {
  return manageableDriveIds(actor);
}

export async function getDriveAccess(actor: UserRow, userId: string) {
  await assertManages(actor, userId);
  const allowed = await grantableDrives(actor);
  if (allowed !== 'all' && allowed.length === 0) return [];
  const drives = await db
    .select({ id: driveAccounts.id, label: driveAccounts.label, email: driveAccounts.email })
    .from(driveAccounts)
    .where(allowed === 'all' ? undefined : inArray(driveAccounts.id, allowed));
  const access = await db.select().from(userDriveAccess).where(eq(userDriveAccess.userId, userId));
  return drives.map((d) => {
    const a = access.find((x) => x.driveAccountId === d.id);
    return { driveAccountId: d.id, label: d.label, email: d.email, canSee: Boolean(a), canEdit: a?.canEdit ?? false };
  });
}

/**
 * Replaces the user's grants on the Drives the actor manages, in one transaction; grants on other Drives
 * (given by the owner) are left alone, and naming a Drive outside the actor's reach is refused.
 */
export async function setDriveAccess(actor: UserRow, userId: string, list: z.infer<typeof DriveAccessListSchema>) {
  await assertManages(actor, userId);
  const allowed = await grantableDrives(actor);
  if (allowed !== 'all' && list.some((a) => !allowed.includes(a.driveAccountId))) throw new AppError('FORBIDDEN', 'You cannot manage this Drive');
  if (allowed !== 'all' && allowed.length === 0) return [];
  await db.transaction(async (tx) => {
    const scope = allowed === 'all' ? undefined : inArray(userDriveAccess.driveAccountId, allowed);
    await tx.delete(userDriveAccess).where(and(eq(userDriveAccess.userId, userId), scope));
    const rows = list.filter((a) => a.canSee).map((a) => ({ userId, driveAccountId: a.driveAccountId, canEdit: a.canEdit }));
    if (rows.length > 0) await tx.insert(userDriveAccess).values(rows);
  });
  forgetUser(userId);
  await writeAudit('user.drive_access', userId, actor.id);
  return getDriveAccess(actor, userId);
}

export const FolderAccessListSchema = z
  .array(z.object({ folderId: z.string().uuid(), canEdit: z.boolean() }))
  .max(200)
  .refine((list) => new Set(list.map((g) => g.folderId)).size === list.length, 'Each folder may appear once');

/** A member's folder grants (on Drives the actor manages) with names, paths and Drive labels (prd F24). */
export async function getFolderAccess(actor: UserRow, userId: string) {
  await assertManages(actor, userId);
  const allowed = await grantableDrives(actor);
  if (allowed !== 'all' && allowed.length === 0) return [];
  const rows = await db
    .select({ grant: userFolderAccess, folder: files, driveLabel: driveAccounts.label })
    .from(userFolderAccess)
    .innerJoin(files, eq(files.id, userFolderAccess.folderId))
    .innerJoin(driveAccounts, eq(driveAccounts.id, files.driveAccountId))
    .where(and(eq(userFolderAccess.userId, userId), allowed === 'all' ? undefined : inArray(files.driveAccountId, allowed)));
  const result = await Promise.all(
    rows.map(async (r) => ({
      folderId: r.folder.id,
      name: r.folder.name,
      path: (await toApiFolder(r.folder)).path,
      driveId: r.folder.driveAccountId,
      driveLabel: r.driveLabel,
      canEdit: r.grant.canEdit,
      trashed: r.folder.trashed,
    })),
  );
  return result.sort((a, b) => `${a.driveLabel}${a.path}`.localeCompare(`${b.driveLabel}${b.path}`));
}

/** Replaces a member's folder grants on the actor's Drives in one transaction; only real folders can be granted. */
export async function setFolderAccess(actor: UserRow, userId: string, list: z.infer<typeof FolderAccessListSchema>) {
  await assertManages(actor, userId);
  const allowed = await grantableDrives(actor);
  const existingRows = await db
    .select({ id: userFolderAccess.folderId, driveId: files.driveAccountId })
    .from(userFolderAccess)
    .innerJoin(files, eq(files.id, userFolderAccess.folderId))
    .where(eq(userFolderAccess.userId, userId));
  const inReach = (driveId: string) => allowed === 'all' || allowed.includes(driveId);
  if (list.length > 0) {
    // New grants need a live folder; an existing grant on a folder that was trashed later may be kept.
    const existing = new Set(existingRows.map((r) => r.id));
    const ids = list.map((g) => g.folderId);
    const found = await db.select({ id: files.id, trashed: files.trashed, driveId: files.driveAccountId }).from(files).where(and(inArray(files.id, ids), eq(files.isFolder, true)));
    const ok = found.filter((f) => !f.trashed || existing.has(f.id));
    if (ok.length !== ids.length) throw new AppError('UNPROCESSABLE', 'Every grant must point to an existing folder');
    if (found.some((f) => !inReach(f.driveId))) throw new AppError('FORBIDDEN', 'You cannot manage this Drive');
  }
  const replaceable = existingRows.filter((r) => inReach(r.driveId)).map((r) => r.id);
  await db.transaction(async (tx) => {
    if (replaceable.length > 0) await tx.delete(userFolderAccess).where(and(eq(userFolderAccess.userId, userId), inArray(userFolderAccess.folderId, replaceable)));
    if (list.length > 0) {
      await tx.insert(userFolderAccess).values(list.map((g) => ({ userId, folderId: g.folderId, canEdit: g.canEdit, grantedBy: actor.id })));
    }
  });
  forgetUser(userId);
  await writeAudit('user.folder_access', `${userId}:${list.map((g) => `${g.folderId}${g.canEdit ? '+edit' : ''}`).join(',')}`, actor.id);
  return getFolderAccess(actor, userId);
}
