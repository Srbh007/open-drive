// @vitest-environment node
// Purpose: teams — owner creates, admins manage their own members (docs/spec-v3-access.md §4), against PGlite.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { users } from '@/server/db/schema'

let db: TestDb
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))

const { listTeams, createTeam, updateTeam, deleteTeam, addMember, removeMember } = await import('./teams')

type U = typeof users.$inferSelect
let s: Seed
let adminA: U
let adminB: U
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  ;[adminA, adminB] = await db
    .insert(users)
    .values([
      { googleSub: 'g-aa', email: 'aa@example.com', name: 'Admin A', status: 'approved', role: 'admin' },
      { googleSub: 'g-ab', email: 'ab@example.com', name: 'Admin B', status: 'approved', role: 'admin' },
    ])
    .returning()
})

describe('createTeam', () => {
  it('owner creates a team with an admin; DTO has admin and members', async () => {
    const team = await createTeam(s.owner, { name: 'Sales', adminId: adminA.id })
    expect(team).toMatchObject({ name: 'Sales', admin: { id: adminA.id, name: 'Admin A', email: 'aa@example.com' }, members: [] })
    expect(team.id).toEqual(expect.any(String))
    expect(team.createdAt).toBeInstanceOf(Date)
  })

  it('refuses a non-admin adminId (422), an unknown one (404) and non-owners (403)', async () => {
    await expect(createTeam(s.owner, { name: 'X', adminId: s.editor.id })).rejects.toMatchObject({ status: 422 })
    await expect(createTeam(s.owner, { name: 'X', adminId: '00000000-0000-4000-8000-000000000000' })).rejects.toMatchObject({ status: 404 })
    await expect(createTeam(adminA, { name: 'X', adminId: adminA.id })).rejects.toMatchObject({ status: 403 })
    await expect(createTeam(s.editor, { name: 'X', adminId: adminA.id })).rejects.toMatchObject({ status: 403 })
  })
})

describe('listTeams', () => {
  it('owner sees all, admin only own teams, user is refused', async () => {
    await createTeam(s.owner, { name: 'Alpha', adminId: adminA.id })
    await createTeam(s.owner, { name: 'Beta', adminId: adminB.id })
    expect((await listTeams(s.owner)).map((t) => t.name)).toEqual(['Alpha', 'Beta'])
    expect((await listTeams(adminA)).map((t) => t.name)).toEqual(['Alpha'])
    await expect(listTeams(s.viewer)).rejects.toMatchObject({ status: 403 })
  })
})

describe('members', () => {
  const pending = async (n: string) =>
    (await db.insert(users).values({ googleSub: `g-${n}`, email: `${n}@example.com`, name: n, status: 'pending', role: 'user' }).returning())[0]

  it('admin adds an unteamed pending user; everything else is the same 404', async () => {
    const team = await createTeam(s.owner, { name: 'Alpha', adminId: adminA.id })
    const other = await createTeam(s.owner, { name: 'Beta', adminId: adminB.id })
    const fresh = await pending('fresh')
    await pending('teamed')
    await addMember(s.owner, other.id, { email: 'teamed@example.com' })
    const added = await addMember(adminA, team.id, { email: 'fresh@example.com' })
    expect(added.members).toEqual([{ id: fresh.id, name: 'fresh', email: 'fresh@example.com', status: 'pending' }])
    // already in a team now, so an admin cannot add them again or pick up anyone from another team
    for (const email of ['fresh@example.com', 'teamed@example.com', 'viewer@example.com', 'ghost@example.com', 'ab@example.com', 'owner@example.com']) {
      await expect(addMember(adminA, team.id, { email })).rejects.toMatchObject({ status: 404, message: expect.stringContaining('No new sign-up') })
    }
  })

  it('the owner can add an approved user or one in another team, idempotently; unknown 404, admin 422', async () => {
    const team = await createTeam(s.owner, { name: 'Alpha', adminId: adminA.id })
    const other = await createTeam(s.owner, { name: 'Beta', adminId: adminB.id })
    await addMember(s.owner, other.id, { email: 'viewer@example.com' })
    const added = await addMember(s.owner, team.id, { email: 'viewer@example.com' })
    expect(added.members).toEqual([{ id: s.viewer.id, name: 'Viewer', email: 'viewer@example.com', status: 'approved' }])
    expect((await addMember(s.owner, team.id, { email: 'viewer@example.com' })).members).toHaveLength(1)
    await expect(addMember(s.owner, team.id, { email: 'ghost@example.com' })).rejects.toMatchObject({ status: 404 })
    await expect(addMember(s.owner, team.id, { email: 'ab@example.com' })).rejects.toMatchObject({ status: 422 })
  })

  it('the owner can add and remove too; removal drops only that member', async () => {
    const team = await createTeam(s.owner, { name: 'Alpha', adminId: adminA.id })
    await addMember(s.owner, team.id, { email: 'viewer@example.com' })
    await addMember(s.owner, team.id, { email: 'editor@example.com' })
    const after = await removeMember(s.owner, team.id, s.viewer.id)
    expect(after.members.map((m) => m.id)).toEqual([s.editor.id])
  })

  it('an admin of another team cannot add or remove; a plain user cannot either', async () => {
    const team = await createTeam(s.owner, { name: 'Alpha', adminId: adminA.id })
    await addMember(s.owner, team.id, { email: 'viewer@example.com' })
    await expect(addMember(adminB, team.id, { email: 'editor@example.com' })).rejects.toMatchObject({ status: 403 })
    await expect(removeMember(adminB, team.id, s.viewer.id)).rejects.toMatchObject({ status: 403 })
    await expect(addMember(s.editor, team.id, { email: 'editor@example.com' })).rejects.toMatchObject({ status: 403 })
    await expect(addMember(adminA, '00000000-0000-4000-8000-000000000000', { email: 'viewer@example.com' })).rejects.toMatchObject({ status: 404 })
  })
})

describe('update and delete', () => {
  it('owner renames, reassigns and deletes; others get 403', async () => {
    const team = await createTeam(s.owner, { name: 'Alpha', adminId: adminA.id })
    expect(await updateTeam(s.owner, team.id, { name: 'Alpha 2' })).toMatchObject({ name: 'Alpha 2', admin: { id: adminA.id } })
    expect((await updateTeam(s.owner, team.id, { adminId: adminB.id })).admin.id).toBe(adminB.id)
    await expect(updateTeam(s.owner, team.id, { adminId: s.viewer.id })).rejects.toMatchObject({ status: 422 })
    await expect(updateTeam(adminA, team.id, { name: 'Mine' })).rejects.toMatchObject({ status: 403 })
    await expect(deleteTeam(adminA, team.id)).rejects.toMatchObject({ status: 403 })
    await expect(deleteTeam(s.owner, team.id)).resolves.toEqual({ id: team.id })
    expect(await listTeams(s.owner)).toEqual([])
    await expect(deleteTeam(s.owner, team.id)).rejects.toMatchObject({ status: 404 })
  })
})
