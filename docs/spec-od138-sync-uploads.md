# Spec · OD-138 automatic Drive sync, Sync button, uploads that survive navigation

Status: approved by owner 30 Nov 2026 ("fix the thing entirely … automatic sync … a sync button on top … push to the branch").
Branch `feat/od138-sync-uploads` (from `feat/od137-smart-storage`). Rules: docs/rules.md.

## Problem (found 30 Nov 2026)
1. `vercel.json` on `main` has no `/api/v1/cron/sync` (removed 12 Nov for the Hobby plan, which allows only daily crons).
   Connecting a Drive only sets `sync_state.status = 'initial'`; nothing ever runs the scan, so the index stays empty and no
   files/folders show. Push channels are only opened for scanned Drives (`renewWatchChannels` skips `!pageToken`), so they never start.
2. The upload queue lives in the Upload page; leaving the page loses the list (and the page's progress UI).
3. A browser upload Google refuses (CORS, usually `NEXT_PUBLIC_APP_URL` ≠ the real origin) retries ~30 s silently before failing.

## Decisions
| # | Decision |
|---|---|
| S1 | **Automatic sync, no 5-minute cron needed:** connecting a Drive starts its first scan at once; opening the portal (GET /drives) or a Drive listing kicks a sync for visible Drives older than 2 min; a scan that runs out of time continues itself in a fresh invocation; when the first scan finishes the push channel opens immediately; the daily cleanup cron also syncs every Drive (catch-up). |
| S2 | **Sync button** at the top of the explorer (CommandBar) for everyone: syncs every Drive the person can see, now. Status per Drive in Settings and on This PC. |
| S3 | **Uploads survive navigation:** the upload queue moves to the portal layout; a small upload dock shows progress on every page; closing the tab while uploading asks first. |
| S4 | **Clear upload errors:** a refused/blocked first chunk fails fast with `MSG.uploadGoogleRefused`. |

## Server contract — Builder A
New `src/server/services/sync-control.ts`:
```ts
export const SYNC_STALE_MS = 2 * 60_000
export const KICK_TTL_SECONDS = 120          // TTL key `sync-kick:<driveId>` so page loads don't re-trigger within 2 min
/** Schedules a sync (after()) for each Drive that is active, not leased (sync_state.locked_until > now), and — unless force — not synced within SYNC_STALE_MS and not kicked within KICK_TTL_SECONDS. */
export async function requestSync(driveIds: string[], opts?: { force?: boolean }): Promise<SyncRequestResult>
/** Drives the user can see (accessibleDriveIds), optionally one id (must be visible, else 404). */
export async function requestSyncForUser(user: UserRow, input: { driveId?: string }, opts?: { force?: boolean }): Promise<SyncRequestResult>
/** One run: performIncrementalSync(driveId, ~250 s). Then: scan unfinished (sync_state.scan_page_token set or status 'initial') → continue in a fresh invocation by fire-and-forget POST/GET to `${NEXT_PUBLIC_APP_URL}/api/v1/cron/sync?drive=<id>` with `Authorization: Bearer ${CRON_SECRET}` (never log the secret); scan just finished and no push channel → open one now (reuse push.ts). Errors → log.error, never throw out of after(). */
export async function runSync(driveId: string): Promise<void>
```
- `GET /api/v1/cron/sync` (existing, auth cron) gains optional query `drive=<uuid>` → `runSync(drive)`; without it unchanged (`syncAllDrives`). Keep `maxDuration` 300.
- New `POST /api/v1/drives/sync` (session; body `{ driveId?: uuid }`) → `requestSyncForUser(user, body, { force: true })` → `SyncRequestResult`.
- Auto kicks (non-blocking, via `after()`): `GET /api/v1/drives` → `requestSync(visible ids)`; `GET /api/v1/drives/:id/items` → `requestSync([id])`; connect callback → `requestSync([newDriveId], { force: true })` (needs `completeDriveConnect` to return the id — it already does).
- `listDrivesForUser` returns `isSyncing` = lease held OR status 'initial'.
- `push.ts`: export a function to open one Drive's channel (refactor out of `renewWatchChannels`, same behaviour).
- Daily cleanup cron: after the purge, run `syncAllDrives(budget)` as its own isolated step.
- No new tables. Audit: none for automatic syncs; `drive.sync` audit for the button (target = started ids count).

## Client contract — Builders C and D
Text keys (already in `src/lib/messages.ts`, OD-138 block): syncNow, syncNowLabel, syncStarted, syncNothingToDo, syncFailed,
syncStatusScanning, syncStatusSynced, syncStatusError, syncLastSynced, syncNever, uploadDockTitle, uploadDockDone,
uploadDockShow, uploadDockHide, uploadLeaveWarning, uploadGoogleRefused. Route `API.drivesSync`. Types: `SyncRequestResult`,
`DriveSummary.isSyncing`. Neither builder edits messages.ts/types.ts/api-routes.ts — ask the planner for more keys.

**Builder D (sync UI):** Sync button in `CommandBar.tsx` top area (icon + MSG.syncNow, aria-label MSG.syncNowLabel) → POST
`API.drivesSync` → toast `syncStarted(n)` or `syncNothingToDo`; while any Drive `isSyncing` (or for 60 s after a click) the
drives query refetches every 5 s, then stops; when a Drive turns from syncing to synced, invalidate `['items']`/`['dashboard']`
so files appear without reload. Settings Drives table: status (Scanning…/Up to date/Sync failed) + last synced (format on the
client after mount only — no hydration mismatch). This PC cards: "Scanning…" while `isSyncing`.

**Builder C (uploads):** move the upload queue (`use-resumable-upload.ts`) into a client `UploadsProvider` rendered in
`src/app/(portal)/layout.tsx` (keep the layout a server component; no Suspense around the shell); the Upload page uses the
context; a small `UploadDock` (bottom-right, collapsible, aria-live progress) on every portal page while uploads exist;
`beforeunload` prompt while any upload is running; first-chunk network/CORS failure → fail fast after 2 quick retries with
`MSG.uploadGoogleRefused`.
