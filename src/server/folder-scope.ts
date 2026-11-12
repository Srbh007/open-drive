// Purpose: folder-tree queries (ancestors, descendants, path) used for API-key folder scope and File.path.
import 'server-only';
import { sql, type SQL } from 'drizzle-orm';
import { queryRows } from '@/server/db/rows';

/** Guards against cycles or absurdly deep trees in Drive data. */
export const MAX_FOLDER_DEPTH = 64;

export type Ancestor = { id: string; name: string; depth: number };

/**
 * Folders above a Google parent id, nearest first, walking parent links inside one Drive.
 * The Drive root itself is not indexed, so the chain stops at the top-level folder.
 */
export async function ancestorsOf(driveAccountId: string, parentProviderId: string | null): Promise<Ancestor[]> {
  if (!parentProviderId) return [];
  return queryRows<Ancestor>(sql`
    WITH RECURSIVE up AS (
      SELECT id, provider_file_id, parent_provider_id, name, 1 AS depth
        FROM files
       WHERE drive_account_id = ${driveAccountId} AND provider_file_id = ${parentProviderId} AND is_folder
      UNION ALL
      SELECT f.id, f.provider_file_id, f.parent_provider_id, f.name, up.depth + 1
        FROM files f
        JOIN up ON f.drive_account_id = ${driveAccountId} AND f.provider_file_id = up.parent_provider_id AND f.is_folder
       WHERE up.depth < ${MAX_FOLDER_DEPTH}
    )
    SELECT id::text AS id, name, depth FROM up ORDER BY depth ASC
  `);
}

/** "/Social Content/Ready" style path of the folder chain (top-level first). */
export function pathFromAncestors(ancestors: Ancestor[], selfName?: string): string {
  const names = [...ancestors].sort((a, b) => b.depth - a.depth).map((a) => a.name);
  if (selfName !== undefined) names.push(selfName);
  return '/' + names.join('/');
}

/** True when the row is one of the folders or sits anywhere below one of them. */
export async function isWithinFolders(
  row: { id: string; driveAccountId: string; parentProviderId: string | null },
  folderIds: string[],
): Promise<boolean> {
  if (folderIds.includes(row.id)) return true;
  const ancestors = await ancestorsOf(row.driveAccountId, row.parentProviderId);
  return ancestors.some((a) => folderIds.includes(a.id));
}

/**
 * SQL fragment: the Google ids of a folder and every folder below it (same Drive, not trashed).
 * Use as `parent_provider_id IN (<fragment>)` for recursive listings.
 */
export function descendantFolderIdsSql(driveAccountId: string, folderProviderId: string): SQL {
  return sql`(
    WITH RECURSIVE down AS (
      SELECT ${folderProviderId}::text AS provider_file_id, 0 AS depth
      UNION ALL
      SELECT f.provider_file_id, down.depth + 1
        FROM files f
        JOIN down ON f.drive_account_id = ${driveAccountId} AND f.parent_provider_id = down.provider_file_id
       WHERE f.is_folder AND NOT f.trashed AND down.depth < ${MAX_FOLDER_DEPTH}
    )
    SELECT provider_file_id FROM down
  )`;
}
