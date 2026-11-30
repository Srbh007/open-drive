# Spec · OD-137 smart storage — contract for builders

Plan and owner decisions: `docs/plan-od137-smart-storage.md` (D1–D9). Rules: `docs/rules.md` (server-only, purpose line,
why-comments, Zod, `defineRoute`, AppError, audit, MSG text, tokens, no console/any/`!`, `as` casts commented).
Already in place (Phase 0, do not change shape): `src/server/db/schema.ts` tables `customFolders`, `customFolderParts`,
`uploadReservations`, column `driveAccounts.inPool`; migration `drizzle/0006_smart_storage.sql`; client types in
`src/lib/types.ts` (PoolDrive, StoragePool, UploadMode, UploadPlanFile, UploadAssignment, UploadPlan, CustomFolder,
CustomFolderDetail, LocatedFileItem, ManifestEntry; DriveSummary.inPool); routes in `src/lib/api-routes.ts`; MSG keys in
`src/lib/messages.ts` (OD-137 block).

## Who may use what
- Pool Drives for a person = Drives with `status = 'active'`, `inPool = true`, and **whole-Drive write** for them
  (`userScope(user)`: `scope.all` or `scope.drives.get(id) === true`). Folder-only grants never take automatic uploads.
- A custom folder is visible to its `createdBy` and to the owner role; everyone else → 404. Files inside are still filtered by
  `visibleFilesSql(userScope(viewer))`.

## Placement engine — `src/server/services/placement.ts` (Builder A)
```ts
export const QUOTA_TTL_SECONDS = 60
export const RESERVATION_TTL_MS = 24 * 60 * 60 * 1000
/** Fresh used/total for a Drive: TTL key `quota:<driveId>` (60 s) → else Google about (src/server/google/changes.ts getDriveAbout) and write drive_accounts.quota_used/quota_total. Google failure → stored values. */
export async function freshQuota(driveAccountId: string): Promise<{ used: number; total: number | null }>
/** Pool Drives with free = total − used − sum(active reservations, expires_at > now) (null total = unlimited). */
export async function poolDrives(user: UserRow): Promise<PoolDrive[]>           // PoolDrive from src/lib/types.ts shape
export async function storagePool(user: UserRow): Promise<StoragePool>          // GET /storage/pool; nextDriveId = round-robin next with any free space
export const UploadPlanSchema = z.object({
  mode: z.enum(['spread', 'whole']),
  customFolderId: z.string().uuid().optional(),  // required for spread
  targetFolderId: z.string().uuid().optional(),  // whole only: an existing folder (e.g. a project) → that folder's Drive (D3)
  files: z.array(z.object({ path: z.string().min(1).max(1024), size: z.number().int().nonnegative() })).min(1).max(5000),
})
export async function planUpload(user: UserRow, input): Promise<UploadPlan>      // POST /uploads/plan (201)
/** Called from completeDirect: subtract the finished file's bytes from its reservation; delete the row at 0. */
export async function releaseReservation(user: UserRow, placementId: string, driveAccountId: string, bytes: number): Promise<void>
export async function purgeExpiredReservations(): Promise<number>               // daily cleanup cron
```
Rules:
1. Validate each `path` (no `..`, no empty segments, every segment passes `FileNameSchema` from upload-rules) and each file with `assertUploadAllowed(name, size, false)`.
2. Round robin: TTL key `rr:<userId>` (30 days) = last Drive id used. Order = pool Drives sorted by `createdAt` then id; start after the last used; pick the first with `free >= needed` (null free = unlimited). Save the new last id.
3. **whole**: needed = total of all sizes, one Drive for everything. With `targetFolderId`: `loadFileForActor(..., 'write', { folder: true })`, use its Drive (must be a pool Drive or the user must have write there — allowed even if `inPool=false`), check free, place inside it. Without it: place at the Drive root. Folder paths: create each needed folder once, parents first (`createFolderIn` from file-ops; reuse an existing same-name child folder found in the index `files` with `isFolder` and not trashed before creating). Each assignment's `folderId` = the files.id of its parent folder, or `null` for the Drive root.
4. **spread**: `customFolderId` required and must be the caller's (Builder B's `loadCustomFolder`). Each file picks its own Drive by rule 2 (advance the pointer per file, subtract earlier picks from free). Directories in paths become **custom subfolders** (Builder B's `ensureCustomSubfolder(user, parentId, name)`), and each file's real parent = Builder B's `ensureCustomFolderPart(user, customFolderId, driveAccountId)` for its (sub)custom folder on its Drive.
5. No Drive can take it → `AppError('UNPROCESSABLE', MSG-equivalent text "Too big for any one Drive…", details { largestFreeBytes })` (text in the service, the UI formats with MSG.uploadTooBig). Empty pool → `AppError('CONFLICT', 'No Drive is set to take automatic uploads')`.
6. Reserve: one `upload_reservations` row per (placementId, Drive) with the summed bytes, `expires_at = now + 24 h`, inside one transaction with the round-robin save.
7. Audit `upload.plan` (placementId, mode, file count, Drive count).
`completeDirect` (src/server/services/uploads.ts) gains optional `placementId` (uuid) + `size` in `DirectCompleteSchema` → call `releaseReservation` after indexing (never fail the upload because of it — log.warn).
`drives.ts`: `UpdateDriveSchema` gains `inPool: z.boolean().optional()`; `listDrivesForUser` returns `inPool`.
Routes: `src/app/api/v1/storage/pool/route.ts` (GET), `src/app/api/v1/uploads/plan/route.ts` (POST, status 201).

## Custom folders, search, manifest — `src/server/services/custom-folders.ts` + `items.ts` (Builder B)
```ts
export const CustomFolderInputSchema = z.object({ name: FileNameSchema, parentId: z.string().uuid().optional() })
export const CustomFolderPatchSchema = z.object({ name: FileNameSchema })
export async function loadCustomFolder(user: UserRow, id: string): Promise<CustomFolderRow>   // 404 unless creator or owner
export async function listCustomFolders(user: UserRow): Promise<CustomFolder[]>                // top level (parentId null) of the caller; owner sees all
export async function getCustomFolder(user: UserRow, id: string): Promise<CustomFolderDetail>  // folder, subfolders, crumbs (root → self)
export async function createCustomFolder(user: UserRow, input): Promise<CustomFolder>          // no Google calls (parts made lazily); 201
export async function renameCustomFolder(user: UserRow, id: string, input): Promise<CustomFolder> // also renames each part folder in Google, best effort
export async function removeCustomFolder(user: UserRow, id: string): Promise<{ id: string }>     // deletes DB rows (tree), keeps all files; audit
export async function ensureCustomSubfolder(user: UserRow, parentId: string, name: string): Promise<CustomFolder>   // find-or-create (same name, same parent)
/** The real folder on that Drive for this custom folder: existing part, else create it — top level in the Drive root, a subfolder inside its parent's part on the same Drive (recursively). */
export async function ensureCustomFolderPart(user: UserRow, customFolderId: string, driveAccountId: string): Promise<FileRow>
/** Files in all parts of this custom folder, merged: one query over (drive, parent) pairs, filtered by visibleFilesSql, not trashed, folders excluded (subfolders are custom subfolders), sort name|modifiedAt|size|type asc/desc, paged (max 100) → paged(LocatedFileItem[]). */
export async function listCustomFolderItems(user: UserRow, id: string, q): Promise<Paged<LocatedFileItem>>
/** Every file under a real folder (recursive, ≤ 64 deep) or a custom folder tree, with its ZIP path; access-checked; paged (limit ≤ 1000, page). Google-native Docs/Sheets/Slides get exportExt docx/xlsx/pptx; other Google-native types are skipped. */
export async function folderManifest(user: UserRow, folderId: string, q): Promise<Paged<ManifestEntry>>
export async function customFolderManifest(user: UserRow, id: string, q): Promise<Paged<ManifestEntry>>
```
Search (`items.ts searchFiles`): each result becomes `LocatedFileItem` (`driveLabel`, `path` of its parent folder chain) computed for the whole page in **one** batched query (no per-row ancestor query).
Routes (one `defineRoute` per method, session auth): `custom-folders/route.ts` (GET list, POST create 201), `custom-folders/[id]/route.ts` (GET, PATCH, DELETE), `custom-folders/[id]/items/route.ts` (GET), `custom-folders/[id]/manifest/route.ts` (GET), `folders/[id]/manifest/route.ts` (GET).
ZIP bytes are fetched by the browser from the existing `GET /api/v1/files/:id/content` (Range supported); Builder B must confirm that route serves Google-native files as Office exports, or add an `export=1` query that does (same access check).

## Not in A/B
UI (Phases C, D), docs/openapi.json updates (Phase E), tests (Sonnet tester).
