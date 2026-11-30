// Purpose: Drizzle schema for the Open Drive index, access control, API keys, events and webhooks (docs/architecture.md §4).
import { sql } from "drizzle-orm";
import { pgTable, pgEnum, uuid, text, boolean, integer, bigint, bigserial, jsonb, timestamp, primaryKey, index, uniqueIndex, type AnyPgColumn } from "drizzle-orm/pg-core";

export const userStatus = pgEnum("user_status", ["pending", "approved", "suspended"]);
export const userRole = pgEnum("user_role", ["user", "admin", "owner"]);
export const linkKind = pgEnum("link_kind", ["edit", "view", "image", "raw"]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  googleSub: text("google_sub"), // null for password-only accounts
  email: text("email").notNull(),
  name: text("name").notNull(),
  image: text("image"),
  status: userStatus("status").notNull().default("pending"),
  role: userRole("role").notNull().default("user"),
  approvedBy: uuid("approved_by"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  // Raised when a password changes or Google is linked: every older session token stops working.
  sessionVersion: integer("session_version").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex().on(t.googleSub), uniqueIndex().on(t.email), index().on(t.status)]);

export const driveAccounts = pgTable("drive_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  googleSub: text("google_sub").notNull(),
  email: text("email").notNull(),
  label: text("label").notNull(),
  color: text("color").notNull(),
  rootFolderId: text("root_folder_id").notNull(),
  refreshTokenEnc: text("refresh_token_enc").notNull(),
  quotaUsed: bigint("quota_used", { mode: "number" }).notNull().default(0),
  quotaTotal: bigint("quota_total", { mode: "number" }),
  status: text("status").notNull().default("active"),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id),
  // OD-137: false keeps this Drive out of automatic upload placement (round robin).
  inPool: boolean("in_pool").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex().on(t.googleSub), index().on(t.createdBy)]);

export const userDriveAccess = pgTable("user_drive_access", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  driveAccountId: uuid("drive_account_id").notNull().references(() => driveAccounts.id, { onDelete: "cascade" }),
  canEdit: boolean("can_edit").notNull().default(false),
}, (t) => [primaryKey({ columns: [t.userId, t.driveAccountId] })]);

export const files = pgTable("files", {
  id: uuid("id").primaryKey().defaultRandom(),
  driveAccountId: uuid("drive_account_id").notNull().references(() => driveAccounts.id, { onDelete: "cascade" }),
  providerFileId: text("provider_file_id").notNull(),
  parentProviderId: text("parent_provider_id"),
  name: text("name").notNull(),
  title: text("title"),
  mimeType: text("mime_type").notNull(),
  isFolder: boolean("is_folder").notNull().default(false),
  size: bigint("size", { mode: "number" }).notNull().default(0),
  hasThumbnail: boolean("has_thumbnail").notNull().default(false),
  webViewLink: text("web_view_link"),
  width: integer("width"), height: integer("height"), durationMs: integer("duration_ms"),
  modifiedAt: timestamp("modified_at", { withTimezone: true }),
  version: text("version"),
  trashed: boolean("trashed").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }),
  checksumSha256: text("checksum_sha256"),
  checksumMd5: text("checksum_md5"),
  description: text("description"),
  postId: text("post_id"),
}, (t) => [
  uniqueIndex().on(t.driveAccountId, t.providerFileId),
  index().on(t.driveAccountId, t.parentProviderId, t.trashed),
  index("files_browse_idx").on(t.driveAccountId, t.parentProviderId, t.isFolder, t.name),
  index().on(t.modifiedAt),
  index("files_post_id_idx").on(t.postId).where(sql`${t.postId} is not null`),
]);

export const userFolderAccess = pgTable("user_folder_access", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  folderId: uuid("folder_id").notNull().references(() => files.id, { onDelete: "cascade" }),
  canEdit: boolean("can_edit").notNull().default(false),
  grantedBy: uuid("granted_by").references(() => users.id, { onDelete: "set null" }),
  grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.folderId] }), index().on(t.folderId)]);

export const annotations = pgTable("annotations", {
  fileId: uuid("file_id").primaryKey().references(() => files.id, { onDelete: "cascade" }),
  caption: text("caption"),
  description: text("description"),
  tags: text("tags").array().notNull().default([]),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const links = pgTable("links", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull(),
  kind: linkKind("kind").notNull(),
  fileId: uuid("file_id").notNull().references(() => files.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").references(() => users.id),
  passwordHash: text("password_hash"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  views: integer("views").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex().on(t.slug), index().on(t.fileId, t.kind)]);

export const syncState = pgTable("sync_state", {
  driveAccountId: uuid("drive_account_id").primaryKey().references(() => driveAccounts.id, { onDelete: "cascade" }),
  pageToken: text("page_token"),
  scanPageToken: text("scan_page_token"),
  status: text("status").notNull().default("initial"),
  error: text("error"),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  userId: uuid("user_id").references(() => users.id),
  linkSlug: text("link_slug"),
  action: text("action").notNull(),
  target: text("target"),
  ip: text("ip"),
}, (t) => [index().on(t.at), index().on(t.action)]);

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const apiKeys = pgTable("api_keys", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  prefix: text("prefix").notNull(),
  secretHash: text("secret_hash").notNull(),
  scopes: text("scopes").array().notNull(),
  folderIds: uuid("folder_ids").array().notNull(),
  rateLimitPerMin: integer("rate_limit_per_min").notNull().default(120),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (t) => [uniqueIndex().on(t.prefix), index().on(t.createdAt)]);

export const apiRequestLog = pgTable("api_request_log", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  apiKeyId: uuid("api_key_id").notNull().references(() => apiKeys.id, { onDelete: "cascade" }),
  method: text("method").notNull(),
  route: text("route").notNull(),
  status: integer("status").notNull(),
  durationMs: integer("duration_ms").notNull(),
  ip: text("ip"),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index().on(t.apiKeyId, t.at), index().on(t.at)]);

export const fileEvents = pgTable("file_events", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  driveAccountId: uuid("drive_account_id").notNull().references(() => driveAccounts.id, { onDelete: "cascade" }),
  fileId: uuid("file_id").references(() => files.id, { onDelete: "set null" }),
  providerFileId: text("provider_file_id").notNull(),
  parentProviderId: text("parent_provider_id"),
  type: text("type", { enum: ["created", "updated", "deleted"] }).notNull(),
  // Folder ids above the file when the event happened; prev_scope_ids is set when the file moved.
  scopeIds: uuid("scope_ids").array().notNull().default(sql`'{}'::uuid[]`),
  prevScopeIds: uuid("prev_scope_ids").array(),
  data: jsonb("data").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index().on(t.driveAccountId, t.id),
  index().on(t.at),
  index("file_events_scope_idx").using("gin", t.scopeIds),
  index("file_events_prev_scope_idx").using("gin", t.prevScopeIds),
]);

export const webhooks = pgTable("webhooks", {
  id: uuid("id").primaryKey().defaultRandom(),
  url: text("url").notNull(),
  secretEnc: text("secret_enc").notNull(),
  events: text("events").array().notNull(),
  folderId: uuid("folder_id").notNull().references(() => files.id, { onDelete: "cascade" }),
  createdByUser: uuid("created_by_user").references(() => users.id, { onDelete: "set null" }),
  createdByKey: uuid("created_by_key").references(() => apiKeys.id, { onDelete: "cascade" }),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index().on(t.active, t.folderId)]);

export const webhookDeliveries = pgTable("webhook_deliveries", {
  id: uuid("id").primaryKey().defaultRandom(),
  webhookId: uuid("webhook_id").notNull().references(() => webhooks.id, { onDelete: "cascade" }),
  eventId: bigint("event_id", { mode: "number" }).references(() => fileEvents.id, { onDelete: "set null" }),
  payload: jsonb("payload").notNull(),
  state: text("state", { enum: ["pending", "delivered", "failed"] }).notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  lastStatus: integer("last_status"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
}, (t) => [
  index("webhook_deliveries_due_idx").on(t.nextAttemptAt).where(sql`${t.state} = 'pending'`),
  index().on(t.webhookId, t.createdAt),
]);

export const uploadSessions = pgTable("upload_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  driveAccountId: uuid("drive_account_id").notNull().references(() => driveAccounts.id, { onDelete: "cascade" }),
  folderId: uuid("folder_id").references(() => files.id, { onDelete: "cascade" }),
  parentProviderId: text("parent_provider_id").notNull(),
  name: text("name").notNull(),
  mimeType: text("mime_type").notNull(),
  sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
  receivedBytes: bigint("received_bytes", { mode: "number" }).notNull().default(0),
  sessionUrlEnc: text("session_url_enc").notNull(),
  state: text("state", { enum: ["open", "complete", "failed", "expired"] }).notNull().default("open"),
  fileId: uuid("file_id").references(() => files.id, { onDelete: "set null" }),
  createdByUser: uuid("created_by_user").references(() => users.id, { onDelete: "set null" }),
  createdByKey: uuid("created_by_key").references(() => apiKeys.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index().on(t.state, t.expiresAt)]);

export const driveWatchChannels = pgTable("drive_watch_channels", {
  driveAccountId: uuid("drive_account_id").primaryKey().references(() => driveAccounts.id, { onDelete: "cascade" }),
  channelId: text("channel_id").notNull(),
  resourceId: text("resource_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [uniqueIndex().on(t.channelId), index().on(t.expiresAt)]);

// TTL store (replaces Upstash): short-lived values and rate-limit windows. UNLOGGED in the migration.
export const cacheEntries = pgTable("cache_entries", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [index().on(t.expiresAt)]);

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
}, (t) => [index().on(t.resetAt)]);

// v3 access model (docs/spec-v3-access.md): teams led by one admin; a user may be in several teams.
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

// Email + password sign-in (scrypt hash, src/server/password.ts); one row per account that has a password.
export const userCredentials = pgTable("user_credentials", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  passwordHash: text("password_hash").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Personal stars (captions and tags in annotations stay shared).
export const userFavorites = pgTable("user_favorites", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  fileId: uuid("file_id").notNull().references(() => files.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.fileId] }), index().on(t.fileId)]);

// OD-137 smart storage (docs/plan-od137-smart-storage.md): a custom folder is one folder in Open Drive whose files are
// spread over several Drives; each Drive that holds part of it has a real folder recorded in custom_folder_parts.
export const customFolders = pgTable("custom_folders", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // Parent custom folder (null = top level); removing a folder removes its whole subtree. AnyPgColumn: self-reference.
  parentId: uuid("parent_id").references((): AnyPgColumn => customFolders.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index().on(t.createdBy, t.parentId)]);

export const customFolderParts = pgTable("custom_folder_parts", {
  customFolderId: uuid("custom_folder_id").notNull().references(() => customFolders.id, { onDelete: "cascade" }),
  driveAccountId: uuid("drive_account_id").notNull().references(() => driveAccounts.id, { onDelete: "cascade" }),
  folderId: uuid("folder_id").notNull().references(() => files.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.customFolderId, t.driveAccountId] }), index().on(t.folderId)]);

// Space held on a Drive by an upload plan until its files finish (or the row expires), so parallel uploads
// never count the same free bytes twice.
export const uploadReservations = pgTable("upload_reservations", {
  id: uuid("id").primaryKey().defaultRandom(),
  placementId: uuid("placement_id").notNull(),
  driveAccountId: uuid("drive_account_id").notNull().references(() => driveAccounts.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  bytes: bigint("bytes", { mode: "number" }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [uniqueIndex().on(t.placementId, t.driveAccountId), index().on(t.driveAccountId, t.expiresAt)]);
