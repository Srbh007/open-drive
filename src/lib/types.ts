// Purpose: types shared by client components and API responses (no server imports).
/** Explorer views (design.md §3 ItemsView); "tiles" is the default. */
export type ViewMode = "tiles" | "xl" | "l" | "m" | "list" | "details" | "gallery";

/** Sort keys the items API accepts (`sort` query); folders always come first. */
export type SortKey = "name" | "modifiedAt" | "type" | "size";

export type SortDir = "asc" | "desc";

export type DriveSummary = { id: string; email: string; label: string; color: string /* token such as "drive-3"; render via driveColor() */; status: string; quotaUsed: number; quotaTotal: number | null; lastSyncedAt: string | null; syncStatus: string | null; access: "drive" | "folders" /* folders = only granted folders inside it (prd F24) */; canEdit: boolean /* false for viewers, Drives without can-edit, or Drives needing reconnect */; inPool: boolean /* OD-137: used for automatic upload placement */; isSyncing?: boolean /* OD-138: a scan or sync is running now (or the first scan has not finished) */; syncError?: boolean /* OD-138: the last sync attempt failed (sync_state.error set) */; syncUpdatedAt?: string | null /* OD-138: sync_state.updated_at (ISO) — moves on every saved scan page, so the UI can tell a long scan is still progressing */; };

export type FileItem = {
  id: string;
  driveAccountId: string;
  name: string;
  title: string | null;
  mimeType: string;
  isFolder: boolean;
  size: number;
  hasThumbnail: boolean;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  modifiedAt: Date | null;
  version?: string | null;
  parentId: string | null;
};

export type LinkKind = "edit" | "view" | "image" | "raw";

export type ShareLinkResult = { slug: string; kind: LinkKind; url: string; created: boolean };

export type DashboardData = { drives: DriveSummary[]; totalStorage: { used: number; total: number }; recentFiles: FileItem[]; };

export type AppSettings = { copy_link_default: "edit" | "view"; copy_link_expiry_days: number | null; upload_max_bytes: number; };

export type ShareLinkRow = { slug: string; kind: LinkKind; fileId: string; fileName: string; url: string; hasPassword: boolean; views: number; expiresAt: string | null; createdAt: string; driveColor: string; };

export type CurrentUser = { id: string; email: string; name: string | null; image: string | null; role: "user" | "admin" | "owner"; status: "pending" | "approved" | "suspended"; teams: { id: string; name: string }[]; hasPassword?: boolean; signedInWithGoogle?: boolean /* signed in with Google in the last 15 min: no current password needed (D4) */; };

/** Team DTO (spec v3 §4): the admin leads it; members are people the admin may manage. */
export type Team = { id: string; name: string; createdAt: string; admin: { id: string; name: string | null; email: string }; members: { id: string; name: string | null; email: string; status: "pending" | "approved" | "suspended" }[]; };

export type ApiKeyScope = "files:read" | "files:write" | "links:create" | "webhooks:manage";

export type ApiKeyRow = { id: string; name: string; prefix: string; scopes: ApiKeyScope[]; folderIds: string[]; folders: { id: string; name: string; path: string }[]; rateLimitPerMin: number; createdAt: string; expiresAt: string | null; lastUsedAt: string | null; };

export type ApiKeyCreated = { apiKey: ApiKeyRow; secret: string };

export type ApiKeyUsageRow = { method: string; route: string; status: number; durationMs: number; at: string };

export type ApiFolder = { id: string; name: string; path: string; driveId: string; updatedAt: string | null };

export type WebhookEvent = "file.created" | "file.updated" | "file.deleted";

export type WebhookRow = { id: string; url: string; events: WebhookEvent[]; folderId: string; folderPath?: string /* list responses only */; active: boolean; createdAt: string };

export type WebhookCreated = { webhook: WebhookRow; secret: string };

export type WebhookDelivery = { id: string; state: "pending" | "delivered" | "failed"; attempts: number; lastStatus: number | null; lastError: string | null; createdAt: string; deliveredAt: string | null };

// ---------- OD-137 smart storage (docs/spec-od137-smart-storage.md) ----------
/** A Drive in the caller's automatic-upload pool; freeBytes = total − used − held by uploads in flight (null = unlimited). */
export type PoolDrive = { id: string; label: string; color: string; freeBytes: number | null; totalBytes: number | null; inPool: boolean; };
export type StoragePool = { drives: PoolDrive[]; largestFreeBytes: number | null; nextDriveId: string | null; };
/** "spread" = each file to its own Drive (custom folders); "whole" = the whole upload to one Drive (projects). */
export type UploadMode = "spread" | "whole";
export type UploadPlanFile = { path: string /* relative path incl. file name, "/" separated */; size: number; };
export type UploadAssignment = { path: string; driveAccountId: string; driveLabel: string; folderId: string | null /* parent folder (files.id); null = Drive root */; };
export type UploadPlan = { placementId: string; mode: UploadMode; totalBytes: number; assignments: UploadAssignment[]; };
export type CustomFolder = { id: string; name: string; parentId: string | null; createdAt: string; driveCount: number; createdByName?: string /* shown to the owner, who sees everyone's custom folders */; };
export type CustomFolderDetail = { folder: CustomFolder; subfolders: CustomFolder[]; crumbs: { id: string; name: string }[]; };
/** A file in a merged custom-folder listing or a search result: where it really lives. */
export type LocatedFileItem = FileItem & { driveLabel: string; path: string /* "/Projects/Site" style folder path in its Drive */; };
/** One file of a folder tree, for "Download as ZIP"; exportExt is set for Google Docs/Sheets/Slides (saved as Office files). */
export type ManifestEntry = { fileId: string; path: string /* inside the ZIP, "/" separated */; size: number; mimeType: string; exportExt: string | null; };

// ---------- OD-138 sync (docs/spec-od138-sync-uploads.md) ----------
export type SyncRequestResult = { started: string[] /* Drive ids */; skipped: string[] /* already running or just synced */; };
