# OD-137 · Smart storage: automatic Drive choice, custom (spread) folders, whole-project uploads, ZIP download, search

Status: Built, tested (456+ tests), reviewed APPROVE (A/B round 3, C/D round 2); production build + Lighthouse pending free disk space.
Repo: `crmelectroglobal-ctrl/Open-drive`, branch **`feat/od137-smart-storage`** from `main` `2ed28da` (local folder is now a git checkout). Push: this branch to Electro Global; `main` of `Srbh007/open-drive` after review.

## Owner's words (30 Nov 2026)
- "If I make a **custom folder**, the data in it is scattered: big or small, each file goes to any Drive by itself — I just need to see it all in that custom folder."
- "If I upload a **project**, I go to Upload directly: it checks the folder size and which Drive has space, and uploads the whole folder there."
- "Project files must stay together in one Drive; downloading a folder must give the whole folder as a **ZIP**."
- "**Search** must find every file and show where it is."

## Decisions
| # | Decision | Why |
|---|---|---|
| D1 | **Custom folder (spread):** each file placed on its own by round robin over Drives with room; the custom folder shows all its files together with a Drive badge | Owner's mode 1; spreads space and Google's ~750 GB/day/account upload cap |
| D2 | **Project upload (whole):** a folder dropped on Upload goes **entirely** to one Drive: total size → round robin among Drives with room for all of it | Owner's mode 2; projects never split |
| D3 | Adding files later to an existing project folder → that folder's own Drive | Keeps projects whole |
| D4 | Round robin per person over the Drives they can edit; per-Drive "use for automatic uploads" switch; **no free-space margin**; space held for uploads in flight | Owner answers Q1–Q4 (30 Nov) |
| D5 | Free space refreshed from Google (`about.storageQuota`), cached 60 s in the TTL store | Stored quota is only set at connect today |
| D6 | Too big for every Drive (one file in mode 1, whole folder in mode 2) → refused before upload, showing the largest free space | A Google file can't be split; a project must not be |
| D7 | **ZIP download** of any folder (project or custom) built **in the browser**, streamed, ZIP64, big files fetched in ranges; Chrome/Edge write straight to disk, other browsers up to ~2 GB | Google has no "zip folder" API; keeps each server request short (300 s limit) and memory flat |
| D8 | **Search** over all Drives incl. custom-folder files; results show Drive + folder path; new uploads searchable at once | Owner request; search already spans Drives — add location + tests |
| D9 | Files stay normal Google files; access checked per file; old upload flow (choose a Drive) stays | No lock-in, no regression |

## Data (migration 0006 — doc first in architecture.md)
| Object | Fields | Why |
|---|---|---|
| `drive_accounts.in_pool` | boolean default true | D4 switch |
| `custom_folders` | id, name, parent_id (self, nullable), created_by, created_at | Custom-folder tree (D1) |
| `custom_folder_parts` | custom_folder_id, drive_account_id, folder_id → files.id | The real folder in each Drive holding part of it (made on first use) |
| `upload_reservations` | id, drive_account_id, user_id, bytes, expires_at | D4 space held in flight |
| TTL key `rr:<userId>` (30 days) | last Drive used | round-robin position |
| TTL key `quota:<driveId>` (60 s) | used, total | D5 |

## Routes (all `defineRoute`, session)
| Route | Does |
|---|---|
| `GET /api/v1/storage/pool` | Pool Drives, fresh free space, largest free, next in turn |
| `POST /api/v1/uploads/plan` `{ mode: 'spread'\|'whole', customFolderId?, targetFolderId?, totalBytes, files: [{ path, size }] }` | Chooses Drive(s): one Drive for `whole`, one per file for `spread`; reserves space; returns the placement |
| (no new upload route) | The browser uploads each assignment with the existing `POST /api/v1/uploads/direct` (driveAccountId + folderId from the plan) straight to Google |
| `POST /api/v1/uploads/direct/complete` (existing) + `placementId` | Index, link into the custom folder, release the reservation |
| `GET/POST/PATCH/DELETE /api/v1/custom-folders[/:id]`, `GET .../:id/items` | Custom folders: create, rename, remove (keeps files), merged paged listing |
| `GET /api/v1/folders/:id/manifest` and `/custom-folders/:id/manifest` | Every file under a folder with path + size (paged, access-checked) for the ZIP |
| `GET /api/v1/search` (existing) | + Drive label and folder path per result |
| `PATCH /api/v1/drives/:id` (existing) + `inPool` | D4 switch |

## Phases (Opus builders, one owner per file · Sonnet tester · independent Opus reviewer must APPROVE)
| Phase | Scope | Runs |
|---|---|---|
| **0 · Docs first** | architecture.md, performance.md (cache rows), openapi.json, memory.md decisions | first |
| **A · Placement engine** | migration 0006; `services/placement.ts` (quota refresh + TTL, reservations, round robin, whole vs spread, D3, D6); `storage/pool`, `uploads/plan`; reservation release; cleanup of expired reservations in the daily cron | parallel with B |
| **B · Custom folders + search** | `services/custom-folders.ts` (CRUD, per-Drive part folders on demand, merged paged listing, access per row); routes; search results with Drive + path; Drive switch | parallel with A |
| **C · Upload screen** | Two clear choices — "Upload project (keeps folder together)" and "Upload to custom folder (spread)"; shows total size and chosen Drive(s) before starting; per-file progress; resumable direct to Google | after A + B |
| **D · Explorer + ZIP** | NavPane "Custom folders"; merged view with Drive badges; create/rename/remove; "Download as ZIP" on any folder (streaming, ZIP64, ranges, progress, cancel, skipped-files note); Settings Drive switch | after A + B, parallel with C |
| **E · Release** | Tests (round-robin order, full-Drive skip, whole-folder fit, project stays in its Drive, reservations under parallel uploads, too-big refusal, merged listing paging/access, search location, manifest + ZIP paths), full Opus review, Lighthouse, clean-checkout gates; push branch (Electro Global) + `main` (personal) | last |

**Owner acceptance (3 Drives):** drop 6 files into a custom folder → spread 1,2,3,1,2,3 and all visible in that folder;
upload 3 projects → each whole on Drives 1, 2, 3; add a file to project 1 → Drive 1; a too-big project is refused
before upload; search finds any file and shows its Drive and folder; "Download as ZIP" gives the full structure.

## Limits (told to the owner)
One file can't be split across Drives · downloads pass through Vercel (monthly data-transfer allowance; check the
Vercel usage page) · Google ~750 GB uploads/day per account · browser tab must stay open while uploading (resumes per file).

## Approval needed
Reply **"Approve, start"**.
