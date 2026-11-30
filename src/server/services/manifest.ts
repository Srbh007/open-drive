// Purpose: "Download as ZIP" manifests — every file under a real or custom folder with its path inside the ZIP (OD-137 D7).
import 'server-only'
import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { UserRow } from '@/server/api/actor'
import { loadFileForActor, userScope, visibleFilesSql } from '@/server/access'
import { MAX_FOLDER_DEPTH } from '@/server/folder-scope'
import { queryRows } from '@/server/db/rows'
import { paged, type Paged } from '@/server/api/response'
import { GOOGLE_EXPORTS } from '@/server/services/share-links'
import { loadCustomFolder } from '@/server/services/custom-folders'
import type { ManifestEntry } from '@/lib/types'

/** Bigger pages than the usual 100: entries are tiny and a big tree should need few round trips. */
export const ManifestQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(1000).default(1000),
})
type ManifestQuery = z.infer<typeof ManifestQuerySchema>

type Row = { fileId: string; dir: string; name: string; size: string | number | null; mimeType: string }

const GOOGLE_NATIVE_PREFIX = 'application/vnd.google-apps.'
// Postgres regex sources (sent as bound parameters): characters Windows refuses in names, and its reserved device names.
const BAD_CHARS_RE = '[<>:"/\\\\|?*\\x01-\\x1f]'
const RESERVED_RE = '^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\\..*)?$'

/** A path segment every OS can unzip: illegal characters → "_", no trailing dots/spaces, empty → "_", reserved → "_" prefix. */
function cleanSql(value: SQL): SQL {
  const c = sql`regexp_replace(regexp_replace(${value}, ${BAD_CHARS_RE}, '_', 'g'), '[. ]+$', '')`
  return sql`(CASE WHEN ${c} = '' THEN '_' WHEN ${c} ~* ${RESERVED_RE} THEN '_' || ${c} ELSE ${c} END)`
}

/** "name<suffix>.ext": the suffix goes before the last extension so the file still opens with the right app. */
function withSuffixSql(name: SQL, suffix: SQL): SQL {
  return sql`(CASE WHEN ${name} ~ '^.+\\.[^.]*$'
    THEN substring(${name} from '^(.+)\\.[^.]*$') || ${suffix} || substring(${name} from '(\\.[^.]*)$')
    ELSE ${name} || ${suffix} END)`
}

/** Google Docs/Sheets/Slides/Drawings are saved as Office files / png, so their ZIP name carries that extension. */
function exportNameSql(): SQL {
  const whens = Object.entries(GOOGLE_EXPORTS).map(
    ([mime, { ext }]) => sql`WHEN files.mime_type = ${mime} AND lower(files.name) NOT LIKE ${`%.${ext}`} THEN files.name || ${`.${ext}`}`,
  )
  return sql`(CASE ${sql.join(whens, sql` `)} ELSE files.name END)`
}

/** Every real folder below this one (≤ 64 deep), carrying cleaned folder names from it down as text[] segments. */
function realFolderDown(driveAccountId: string, providerFileId: string): SQL {
  return sql`
    down AS (
      SELECT ${driveAccountId}::uuid AS drive_account_id, ${providerFileId}::text AS provider_file_id, ARRAY[]::text[] AS segs, 0 AS depth
      UNION ALL
      SELECT f.drive_account_id, f.provider_file_id, down.segs || ${cleanSql(sql`f.name`)}, down.depth + 1
        FROM files f
        JOIN down ON f.drive_account_id = down.drive_account_id AND f.parent_provider_id = down.provider_file_id
       WHERE f.is_folder AND NOT f.trashed AND down.depth < ${MAX_FOLDER_DEPTH}
    )`
}

/**
 * The custom folder tree joined to its live part folders: files directly in each part belong to that (sub)folder.
 * Real subfolders inside a part are not walked — custom subfolders' parts are such folders and would count twice.
 */
function customFolderDown(customFolderId: string): SQL {
  return sql`
    tree AS (
      SELECT id, ARRAY[]::text[] AS segs, 0 AS depth FROM custom_folders WHERE id = ${customFolderId}::uuid
      UNION ALL
      SELECT c.id, tree.segs || ${cleanSql(sql`c.name`)}, tree.depth + 1
        FROM custom_folders c JOIN tree ON c.parent_id = tree.id
       WHERE tree.depth < ${MAX_FOLDER_DEPTH}
    ),
    down AS (
      SELECT pf.drive_account_id, pf.provider_file_id, tree.segs
        FROM tree
        JOIN custom_folder_parts p ON p.custom_folder_id = tree.id
        JOIN files pf ON pf.id = p.folder_id AND NOT pf.trashed
    )`
}

/**
 * Final ZIP names are worked out for the whole tree before paging, so they are unique across all pages: cleaned names
 * (with export extension) that clash case-insensitively get " (n)"; a numbered name that still clashes with a real
 * file of that name gets the file's short id as well.
 */
async function manifestPage(down: SQL, visible: SQL | undefined, q: ManifestQuery): Promise<Paged<ManifestEntry>> {
  const exportable = sql.join(Object.keys(GOOGLE_EXPORTS).map((m) => sql`${m}`), sql`, `)
  const picked = sql`
    WITH RECURSIVE ${down},
    picked AS (
      SELECT files.id, files.size, files.mime_type, array_to_string(down.segs, '/') AS dir, ${cleanSql(exportNameSql())} AS fname
        FROM files
        JOIN down ON files.drive_account_id = down.drive_account_id AND files.parent_provider_id = down.provider_file_id
       WHERE NOT files.is_folder AND NOT files.trashed
         AND (files.mime_type NOT LIKE ${`${GOOGLE_NATIVE_PREFIX}%`} OR files.mime_type IN (${exportable}))
         AND ${visible ?? sql`true`}
    ),
    numbered AS (
      SELECT picked.*, row_number() OVER (PARTITION BY lower(dir), lower(fname) ORDER BY id) AS dup FROM picked
    ),
    named AS (
      SELECT numbered.*, CASE WHEN dup = 1 THEN fname ELSE ${withSuffixSql(sql`fname`, sql`' (' || (dup - 1) || ')'`)} END AS name1
        FROM numbered
    ),
    ranked AS (
      SELECT named.*, row_number() OVER (PARTITION BY lower(dir), lower(name1) ORDER BY dup, id) AS clash FROM named
    )`
  const finalName = sql`CASE WHEN clash = 1 THEN name1 ELSE ${withSuffixSql(sql`name1`, sql`' ~' || left(id::text, 8)`)} END`
  const [rows, [{ total }]] = await Promise.all([
    queryRows<Row>(sql`${picked}
      SELECT id::text AS "fileId", dir, ${finalName} AS name, size, mime_type AS "mimeType"
        FROM ranked
       ORDER BY lower(dir), lower(fname), dup, id
       LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`),
    queryRows<{ total: number }>(sql`${picked} SELECT count(*)::int AS total FROM ranked`),
  ])
  const entries = rows.map((r) => ({
    fileId: r.fileId,
    path: (r.dir ? `${r.dir}/` : '') + r.name,
    size: Number(r.size ?? 0),
    mimeType: r.mimeType,
    exportExt: GOOGLE_EXPORTS[r.mimeType]?.ext ?? null,
  }))
  return paged(entries, { page: q.page, limit: q.limit, total })
}

/** Every file under a real folder the caller can read, paths relative to it (the UI adds the folder's own name). */
export async function folderManifest(user: UserRow, folderId: string, q: ManifestQuery): Promise<Paged<ManifestEntry>> {
  const [folder, scope] = await Promise.all([loadFileForActor({ kind: 'user', user }, folderId, 'read', { folder: true }), userScope(user)])
  return manifestPage(realFolderDown(folder.driveAccountId, folder.providerFileId), visibleFilesSql(scope), q)
}

/** Every file in a custom folder tree (all Drives), with custom subfolders as ZIP folders; per-file access still applies. */
export async function customFolderManifest(user: UserRow, id: string, q: ManifestQuery): Promise<Paged<ManifestEntry>> {
  const [folder, scope] = await Promise.all([loadCustomFolder(user, id), userScope(user)])
  return manifestPage(customFolderDown(folder.id), visibleFilesSql(scope), q)
}
