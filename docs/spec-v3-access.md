# Spec · v3 access model (OD-131..135) — roles, teams, own Drives, password login, favorites, speed

Plan: `docs/task.md` → "v3.0 plan". Owner answers (2026-11-15): a user may be in **several teams**; an admin
can **view and edit** the Drives of their team members. Rules: `docs/rules.md` (server-only, purpose line,
why-comments, Zod, `defineRoute`, no `any`, no `!`, `as` casts commented, `AppError`, audit, < 400 lines/file).

## Roadmap (one migration `0004_v3_access`, built in this order, each step gated by tests + Opus review)

| Step | Owner | Files |
|---|---|---|
| S1 schema + migration | Opus | `db/schema.ts`, `drizzle/0004_v3_access.sql` |
| S2 access + teams + users services | Opus | `access.ts`, `services/teams.ts`, `services/users.ts`, `api/actor.ts` |
| S3 login (password + Google, owner emails) | Opus | `auth.ts`, `services/auth-credentials.ts`, `env.ts`, `password.ts` |
| S4 own Drives | Opus | `services/drives.ts` |
| S5 routes + favorites + small role fixes + speed | Sonnet | route files, `items.ts`, `share-links.ts`, `webhooks.ts`, `file-ops.ts`, `uploads.ts` |
| S6 UI | Sonnet | login page, Team screen, Settings password, types, admin/owner gating |
| S7 tests | Sonnet | `src/test/fixtures.ts`, existing tests, new suites |
| S8 docs | Haiku | architecture, prd, openapi.json, README, SETUP_GUIDE, memory, task |

## 1. Roles

`user_role` = `'user' | 'admin' | 'owner'` (default `'user'`). Migration maps `viewer`/`editor` → `user`; grants of
former viewers get `can_edit = false` (they were read-only before). `ROLE_RANK = { user: 0, admin: 1, owner: 2 }`.
Edit rights come **only** from ownership and grants — never from the role alone (except owner = everything).

- **owner** — every Drive, every user, every team, platform settings (settings, appearance, API keys, webhooks).
- **admin** — leads teams (created by the owner). Sees and edits: own Drives + Drives connected by members of any
  team they lead + their own grants. Manages (approve/suspend, Drive/folder grants) only members of their teams,
  and only on Drives they can manage. Cannot change roles.
- **user** — own Drives (write) + grants given to them (read or write per grant).

The owner account cannot be changed by anyone. Nobody changes their own role or status.

## 2. Database (S1)

```ts
export const userRole = pgEnum("user_role", ["user", "admin", "owner"]);
users.googleSub: text("google_sub")            // NULLABLE now (password-only accounts); unique index stays
users.role default "user"

export const teams = pgTable("teams", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  adminId: uuid("admin_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index().on(t.adminId)]);

export const teamMembers = pgTable("team_members", {
  teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
  addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.teamId, t.userId] }), index().on(t.userId)]);

export const userCredentials = pgTable("user_credentials", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  passwordHash: text("password_hash").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const userFavorites = pgTable("user_favorites", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  fileId: uuid("file_id").notNull().references(() => files.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.fileId] }), index().on(t.fileId)]);
```
`drive_accounts.created_by` = the person who connected the Drive = **Drive owner** (already exists).
`annotations.favorite` is dropped after copying stars into `user_favorites` for `annotations.updated_by`.
Also: index `drive_accounts(created_by)`; trigram index on `lower(coalesce(annotations.caption,''))`; RLS on new tables.

## 3. Access (S2) — `src/server/access.ts`

```ts
export type UserScope = { all: boolean; drives: Map<string, boolean>; folders: FolderGrant[] } // unchanged shape
userScope(user)                    // owner → all. Else drives = own (true) ∪ team Drives if admin (true) ∪ grants (canEdit); true wins
assertDriveAccess(user, driveId, need)     // no role checks any more; scope decides
rightOnRow / assertRowAccess / visibleFilesSql / accessibleDriveIds / loadFileForActor   // unchanged API, no role caps
export async function manageableDriveIds(user): Promise<string[] | 'all'>  // owner 'all'; else own + (admin) team-member Drives
export async function assertDriveManager(user, driveId): Promise<void>      // relabel/disconnect/grant on a Drive; 403 'You cannot manage this Drive'
export async function ledUserIds(user): Promise<Set<string>>               // admin: members of teams they lead; owner/user: empty
```

## 4. Teams (S2) — `src/server/services/teams.ts`

```ts
TeamInputSchema   = z.object({ name: z.string().trim().min(1).max(80), adminId: z.string().uuid() })
TeamPatchSchema   = z.object({ name: ..optional(), adminId: ..optional() }).refine(any)
AddMemberSchema   = z.object({ email: z.string().trim().toLowerCase().email() })
listTeams(actor)                 // owner: all teams; admin: teams they lead; user: 403
createTeam(actor, input)         // owner only; adminId must be an approved user with role 'admin'
updateTeam(actor, id, input)     // owner only; same check on adminId
deleteTeam(actor, id)            // owner only
addMember(actor, teamId, input)  // owner or the team's admin; target must exist and have role 'user'; idempotent
removeMember(actor, teamId, userId) // owner or the team's admin
```
Team DTO: `{ id, name, createdAt, admin: { id, name, email }, members: { id, name, email, status }[] }`.
Audit actions: `team.create`, `team.update`, `team.delete`, `team.member_add`, `team.member_remove`.

## 5. Users (S2) — `src/server/services/users.ts`

`UpdateUserSchema.role` = `z.enum(['user','admin'])`. Public user DTO adds `teams: { id, name }[]` (team names
this user is a member of) and `hasPassword: boolean` only in `/me`.
- `listUsers(actor)`: owner → everyone; admin → members of led teams ∪ pending users who are in no team.
- `updateUser(actor, targetId, input)`: self → 403; target owner → 403; `role` only by owner; demoting an admin who
  still leads a team → 409 `Reassign this admin's teams first`; admin may change `status` only of led members.
- `getDriveAccess(actor, userId)` / `setDriveAccess(...)`: actor must manage the user (owner, or admin leading
  them). Listed and editable Drives = `manageableDriveIds(actor)`. PUT touches only rows on those Drives (grants the
  owner gave on other Drives stay); a listed Drive outside that set → 403.
- `getFolderAccess` / `setFolderAccess`: same rule on the folders' Drives.

## 6. Routes

| Method & path | auth / role | Service |
|---|---|---|
| GET `/api/v1/teams` | session, admin | `listTeams` |
| POST `/api/v1/teams` | session, owner | `createTeam` (201) |
| PATCH `/api/v1/teams/:id` | session, owner | `updateTeam` |
| DELETE `/api/v1/teams/:id` | session, owner | `deleteTeam` |
| POST `/api/v1/teams/:id/members` | session, admin | `addMember` (201) |
| DELETE `/api/v1/teams/:id/members/:userId` | session, admin | `removeMember` |
| PUT `/api/v1/me/password` | session | `changePassword` body `{ currentPassword?: string, newPassword: string }` |
| GET/PUT `/api/v1/admin/users/...` | session, admin | now pass `actor.user` into every service call |
| `role: 'editor'` routes | session, **no role** | rows/grants decide write |
| settings PATCH, appearance PUT, api-keys*, webhooks* | **owner** | unchanged services |
| drives/connect, connect/callback | session, **no role** | any approved user connects own Drives |
| PATCH/DELETE `/drives/:id` | session, no role | service calls `assertDriveManager` first |

## 7. Login (S3)

- Sessions: `users.session_version` (migration 0005) is raised on password change and first Google link; older
  tokens are refused (API 401, jwt callback signs out). Admins add only pending, unteamed sign-ups to teams.
- Env `OWNER_EMAILS` (comma separated, ≥ 1 valid email, lower-cased) replaces `OWNER_EMAIL`.
  Value for this deployment: `sharmasaurabh2604@gmail.com,saurabh.electroglobal@gmail.com`.
- `src/server/password.ts`: `hashPassword(pw)` → `scrypt$16384$8$1$<salt b64url>$<hash b64url>` (64-byte key,
  16-byte salt); `verifyPassword(pw, stored)` timing-safe; `PasswordSchema = z.string().min(8).max(200)`.
- `src/server/services/auth-credentials.ts`:
  `passwordSignIn({ email, password, mode: 'signin'|'register', name? }, ip)` → `UserRow | null` (server only)
  1. Rate limit `rl:login` 10 per 10 min per `email|ip`; over limit → null.
  2. Existing user with a credential → verify; wrong → null; suspended → null.
  3. **Owner addresses never sign up by password** (review BLOCKER, owner chose "Google first" 2026-11-15): an
     `OWNER_EMAILS` address becomes the owner only via a verified Google sign-in; afterwards a password can be added.
  4. `register` with no existing user → create `role 'user', status 'pending'` + hash, audit `user.register`.
  5. Existing user without a password (Google account) → null (they add one in Settings while signed in).
  `changePassword(user, input)`: has credential → `currentPassword` must verify (else 403); no credential → set.
- `auth.ts`: providers Google + Credentials `id: "password"` (fields email, password, mode, name). Google sign-in:
  look up by `google_sub`, else by **verified** email (links Google to an existing password account), else create
  (`owner`+approved if email in `OWNER_EMAILS` and verified, else `user`+pending). Owner promotion on every Google
  sign-in stays. Demo provider unchanged except `googleSub?.startsWith('demo-')`.
- Login page: email, password, optional name, buttons "Sign in" / "Create account", plus "Continue with Google".
  Errors come back as `/login?error=...` and show `MSG.loginFailed`.

## 8. Own Drives (S4)

`completeDriveConnect`: if a Drive with this Google account exists and its `created_by` is another person and the
actor is not the owner → `AppError('CONFLICT', 'This Google account is already connected by someone else')`.
New Drives get `created_by = actor`.

## 9. Favorites (S5)

`getAnnotation(fileId, userId)` returns `favorite` from `user_favorites`; `saveAnnotation(fileId, userId, input)`
writes caption/description/tags to `annotations` (shared) and `favorite` to `user_favorites` (insert / delete).
`listFavorites` and `searchFiles(favorites=true)` filter by the caller's `user_favorites`.

## 10. Speed (S5)

- `requireSessionUser`: user row cached in process memory 10 s (`userRowCache`), cleared by `updateUser` and team
  changes on that instance (`forgetUser(id)`); suspension reaches other instances within 10 s.
- `grantedRoots`: one query for all ancestor chains instead of one per grant.
- Thumbnails: `cache-control: private, max-age=604800` when the file has a version (ETag already versioned).
