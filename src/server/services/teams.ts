// Purpose: teams — the owner creates teams and appoints one admin each; admins add and remove members
// (a user may be in several teams). Membership decides which Drives an admin sees (docs/spec-v3-access.md §4).
import 'server-only'
import { and, asc, eq, inArray, notExists } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/server/db'
import { driveAccounts, teamMembers, teams, users } from '@/server/db/schema'
import { AppError } from '@/server/api/errors'
import type { UserRow } from '@/server/api/actor'
import { forgetUser } from '@/server/user-cache'
import { writeAudit } from '@/server/audit'

const NameSchema = z.string().trim().min(1).max(80)
export const TeamInputSchema = z.object({ name: NameSchema, adminId: z.string().uuid() })
export const TeamPatchSchema = z
  .object({ name: NameSchema.optional(), adminId: z.string().uuid().optional() })
  .refine((v) => v.name !== undefined || v.adminId !== undefined, 'Nothing to update')
export const AddMemberSchema = z.object({ email: z.string().trim().toLowerCase().email() })

type TeamRow = typeof teams.$inferSelect

function assertOwner(actor: UserRow): void {
  if (actor.role !== 'owner') throw new AppError('FORBIDDEN', 'Only the owner can manage teams')
}

/** A team's admin must be an approved account with the admin role. */
async function assertAdminUser(adminId: string): Promise<void> {
  const [u] = await db.select({ role: users.role, status: users.status }).from(users).where(eq(users.id, adminId)).limit(1)
  if (!u) throw new AppError('NOT_FOUND', 'Admin not found')
  if (u.role !== 'admin' || u.status !== 'approved') throw new AppError('UNPROCESSABLE', 'The team admin must be an approved admin')
}

/** Loads a team the actor may change members of: the owner, or the admin who leads it. */
async function manageableTeam(actor: UserRow, teamId: string): Promise<TeamRow> {
  const [team] = await db.select().from(teams).where(eq(teams.id, teamId)).limit(1)
  if (!team) throw new AppError('NOT_FOUND', 'Team not found')
  if (actor.role !== 'owner' && team.adminId !== actor.id) throw new AppError('FORBIDDEN', 'You do not lead this team')
  return team
}

/** Team DTOs with admin and members, in one query per table (no per-team queries). */
async function toTeams(rows: TeamRow[]) {
  if (rows.length === 0) return []
  const ids = rows.map((t) => t.id)
  const members = await db
    .select({ teamId: teamMembers.teamId, id: users.id, name: users.name, email: users.email, status: users.status })
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.userId))
    .where(inArray(teamMembers.teamId, ids))
    .orderBy(asc(users.name))
  const admins = await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, rows.map((t) => t.adminId)))
  const adminById = new Map(admins.map((a) => [a.id, a]))
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    createdAt: t.createdAt,
    admin: adminById.get(t.adminId) ?? { id: t.adminId, name: '', email: '' },
    members: members.filter((m) => m.teamId === t.id).map((m) => ({ id: m.id, name: m.name, email: m.email, status: m.status })),
  }))
}

export async function listTeams(actor: UserRow) {
  if (actor.role === 'user') throw new AppError('FORBIDDEN', 'You do not have permission for this action')
  const rows = await db
    .select()
    .from(teams)
    .where(actor.role === 'owner' ? undefined : eq(teams.adminId, actor.id))
    .orderBy(asc(teams.name))
  return toTeams(rows)
}

async function teamById(id: string) {
  const [team] = await db.select().from(teams).where(eq(teams.id, id)).limit(1)
  if (!team) throw new AppError('NOT_FOUND', 'Team not found')
  return (await toTeams([team]))[0]
}

export async function createTeam(actor: UserRow, input: z.infer<typeof TeamInputSchema>) {
  assertOwner(actor)
  await assertAdminUser(input.adminId)
  const [team] = await db.insert(teams).values({ name: input.name, adminId: input.adminId }).returning()
  forgetUser(input.adminId)
  await writeAudit('team.create', team.id, actor.id)
  return teamById(team.id)
}

export async function updateTeam(actor: UserRow, id: string, input: z.infer<typeof TeamPatchSchema>) {
  assertOwner(actor)
  const [before] = await db.select({ adminId: teams.adminId }).from(teams).where(eq(teams.id, id)).limit(1)
  if (before) forgetUser(before.adminId)
  if (input.adminId) forgetUser(input.adminId)
  if (input.adminId) await assertAdminUser(input.adminId)
  const rows = await db
    .update(teams)
    .set({ ...(input.name ? { name: input.name } : {}), ...(input.adminId ? { adminId: input.adminId } : {}) })
    .where(eq(teams.id, id))
    .returning({ id: teams.id })
  if (rows.length === 0) throw new AppError('NOT_FOUND', 'Team not found')
  await writeAudit('team.update', id, actor.id)
  return teamById(id)
}

export async function deleteTeam(actor: UserRow, id: string) {
  assertOwner(actor)
  const rows = await db.delete(teams).where(eq(teams.id, id)).returning({ id: teams.id, adminId: teams.adminId })
  for (const r of rows) forgetUser(r.adminId)
  if (rows.length === 0) throw new AppError('NOT_FOUND', 'Team not found')
  await writeAudit('team.delete', id, actor.id)
  return { id }
}

/**
 * Adds a person by email; adding twice is harmless. The owner may add any user. An admin may only pick up a new
 * sign-up (pending, in no team yet) — otherwise an admin could pull anyone's Drives into their reach. Every
 * refusal to an admin uses one message, so the form cannot be used to test which emails have accounts.
 */
export async function addMember(actor: UserRow, teamId: string, input: z.infer<typeof AddMemberSchema>) {
  const team = await manageableTeam(actor, teamId)
  const inNoTeam = notExists(db.select({ id: teamMembers.userId }).from(teamMembers).where(eq(teamMembers.userId, users.id)))
  // A user the owner set back to pending may already own Drives; those must not move into an admin's reach.
  const ownsNoDrive = notExists(db.select({ id: driveAccounts.id }).from(driveAccounts).where(eq(driveAccounts.createdBy, users.id)))
  const [target] = await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(and(eq(users.email, input.email), actor.role === 'owner' ? undefined : and(eq(users.status, 'pending'), inNoTeam, ownsNoDrive)))
    .limit(1)
  if (actor.role !== 'owner' && (!target || target.role !== 'user')) {
    throw new AppError('NOT_FOUND', 'No new sign-up with this email; ask them to create an account first, or ask the owner')
  }
  if (!target) throw new AppError('NOT_FOUND', 'No account with this email; ask them to sign up first')
  if (target.role !== 'user') throw new AppError('UNPROCESSABLE', 'Only users can be team members')
  await db.insert(teamMembers).values({ teamId: team.id, userId: target.id, addedBy: actor.id }).onConflictDoNothing()
  forgetUser(team.adminId)
  await writeAudit('team.member_add', `${team.id}:${target.id}`, actor.id)
  return teamById(team.id)
}

export async function removeMember(actor: UserRow, teamId: string, userId: string) {
  const team = await manageableTeam(actor, teamId)
  await db.delete(teamMembers).where(and(eq(teamMembers.teamId, team.id), eq(teamMembers.userId, userId)))
  forgetUser(team.adminId)
  await writeAudit('team.member_remove', `${team.id}:${userId}`, actor.id)
  return teamById(team.id)
}

/** Team names per user, for the Team screen. */
export async function teamsOfUsers(userIds: string[]): Promise<Map<string, { id: string; name: string }[]>> {
  const out = new Map<string, { id: string; name: string }[]>()
  if (userIds.length === 0) return out
  const rows = await db
    .select({ userId: teamMembers.userId, id: teams.id, name: teams.name })
    .from(teamMembers)
    .innerJoin(teams, eq(teams.id, teamMembers.teamId))
    .where(inArray(teamMembers.userId, userIds))
  for (const r of rows) out.set(r.userId, [...(out.get(r.userId) ?? []), { id: r.id, name: r.name }])
  return out
}

/** True when the admin leads at least one team (blocks demoting them until the teams move). */
export async function leadsAnyTeam(userId: string): Promise<boolean> {
  const [row] = await db.select({ id: teams.id }).from(teams).where(eq(teams.adminId, userId)).limit(1)
  return Boolean(row)
}
