// Purpose: create, verify, rotate and revoke service API keys (prd F14). Secrets are shown once and stored hashed.
import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { env } from '@/env';
import { db } from '@/server/db';
import { apiKeys, apiRequestLog, files } from '@/server/db/schema';
import { AppError } from '@/server/api/errors'
import { toApiFolder } from '@/server/services/api-files';

export const KEY_SCOPES = ['files:read', 'files:write', 'links:create', 'webhooks:manage'] as const;
export type KeyScope = (typeof KEY_SCOPES)[number];
export type ApiKeyRow = typeof apiKeys.$inferSelect;

const KEY_PATTERN = /^od_live_([a-z0-9]{8})_([a-f0-9]{64})$/;
const PREFIX_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const DEFAULT_EXPIRY_DAYS = 90;

export const CreateKeySchema = z.object({
  name: z.string().trim().min(1).max(80),
  scopes: z.array(z.enum(KEY_SCOPES)).min(1),
  folderIds: z.array(z.string().uuid()).min(1).max(20),
  expiresInDays: z.number().int().min(1).max(365).nullable().default(DEFAULT_EXPIRY_DAYS),
  rateLimitPerMin: z.number().int().min(1).max(1000).default(120),
});
export type CreateKeyInput = z.infer<typeof CreateKeySchema>;

export const UpdateKeySchema = CreateKeySchema.pick({ name: true, scopes: true, folderIds: true, rateLimitPerMin: true }).partial();

function hashSecret(secret: string): string {
  return createHash('sha256').update(secret + env.API_KEY_PEPPER).digest('hex');
}

function randomPrefix(): string {
  const bytes = randomBytes(8);
  return Array.from(bytes, (b) => PREFIX_ALPHABET[b % PREFIX_ALPHABET.length]).join('');
}

/** Builds a fresh key string; only the hash and prefix are ever stored. */
export function generateKeyMaterial(): { key: string; prefix: string; secretHash: string } {
  const prefix = randomPrefix();
  const secret = randomBytes(32).toString('hex');
  return { key: `od_live_${prefix}_${secret}`, prefix, secretHash: hashSecret(secret) };
}

export function parseKey(raw: string): { prefix: string; secret: string } | null {
  const match = KEY_PATTERN.exec(raw.trim());
  return match ? { prefix: match[1], secret: match[2] } : null;
}

// Folders must exist, be folders and not be trashed, or the key would silently reach nothing.
async function assertFolders(folderIds: string[]): Promise<void> {
  const rows = await db
    .select({ id: files.id })
    .from(files)
    .where(and(inArray(files.id, folderIds), eq(files.isFolder, true), eq(files.trashed, false)));
  if (rows.length !== new Set(folderIds).size) throw new AppError('UNPROCESSABLE', 'Every folder must be an existing folder');
}

/** Returns the full key exactly once; callers must show it and never store it. */
export async function createApiKey(input: CreateKeyInput, createdBy: string) {
  await assertFolders(input.folderIds);
  const material = generateKeyMaterial();
  const expiresAt = input.expiresInDays ? new Date(Date.now() + input.expiresInDays * 86_400_000) : null;
  const [row] = await db
    .insert(apiKeys)
    .values({
      name: input.name,
      prefix: material.prefix,
      secretHash: material.secretHash,
      scopes: input.scopes,
      folderIds: input.folderIds,
      rateLimitPerMin: input.rateLimitPerMin,
      createdBy,
      expiresAt,
    })
    .returning();
  return { apiKey: toPublicKey(row), secret: material.key };
}

/** Verifies a bearer key in constant time; returns null for any invalid, revoked or expired key. */
export async function verifyApiKey(raw: string, now = new Date()): Promise<ApiKeyRow | null> {
  const parsed = parseKey(raw);
  if (!parsed) return null;
  const [row] = await db.select().from(apiKeys).where(eq(apiKeys.prefix, parsed.prefix)).limit(1);
  if (!row) return null;
  const expected = Buffer.from(row.secretHash, 'hex');
  const given = Buffer.from(hashSecret(parsed.secret), 'hex');
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  if (row.revokedAt) return null;
  if (row.expiresAt && row.expiresAt <= now) return null;
  return row;
}

/** Keys with their folders resolved to names and paths, so the settings screen needs one request. */
export async function listApiKeys() {
  const rows = await db.select().from(apiKeys).where(isNull(apiKeys.revokedAt)).orderBy(desc(apiKeys.createdAt));
  const folderIds = [...new Set(rows.flatMap((r) => r.folderIds))];
  const folderRows = folderIds.length > 0 ? await db.select().from(files).where(inArray(files.id, folderIds)) : [];
  const folders = new Map<string, { id: string; name: string; path: string }>();
  for (const row of folderRows) {
    const folder = await toApiFolder(row);
    folders.set(row.id, { id: folder.id, name: folder.name, path: folder.path });
  }
  return rows.map((r) => ({ ...toPublicKey(r), folders: r.folderIds.map((id) => folders.get(id) ?? { id, name: '(deleted folder)', path: '' }) }));
}

export async function updateApiKey(id: string, input: z.infer<typeof UpdateKeySchema>) {
  if (input.folderIds) await assertFolders(input.folderIds);
  const [row] = await db
    .update(apiKeys)
    .set(input)
    .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
    .returning();
  if (!row) throw new AppError('NOT_FOUND', 'API key not found');
  return toPublicKey(row);
}

export async function revokeApiKey(id: string): Promise<void> {
  const rows = await db
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
    .returning({ id: apiKeys.id });
  if (rows.length === 0) throw new AppError('NOT_FOUND', 'API key not found');
}

/** Rotation keeps name, scopes and folders, revokes the old secret and returns the new one once. */
export async function rotateApiKey(id: string, userId: string) {
  const [old] = await db.select().from(apiKeys).where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt))).limit(1);
  if (!old) throw new AppError('NOT_FOUND', 'API key not found');
  const remainingDays = old.expiresAt ? Math.max(1, Math.ceil((old.expiresAt.getTime() - Date.now()) / 86_400_000)) : null;
  const created = await createApiKey(
    {
      name: old.name,
      scopes: old.scopes as KeyScope[], // stored values were validated against KEY_SCOPES on write
      folderIds: old.folderIds,
      expiresInDays: remainingDays,
      rateLimitPerMin: old.rateLimitPerMin,
    },
    userId,
  );
  await revokeApiKey(id);
  return created;
}

export async function keyUsage(id: string) {
  return db
    .select({ method: apiRequestLog.method, route: apiRequestLog.route, status: apiRequestLog.status, durationMs: apiRequestLog.durationMs, at: apiRequestLog.at })
    .from(apiRequestLog)
    .where(eq(apiRequestLog.apiKeyId, id))
    .orderBy(desc(apiRequestLog.at))
    .limit(100);
}

export function toPublicKey(row: ApiKeyRow) {
  return {
    id: row.id,
    name: row.name,
    prefix: `od_live_${row.prefix}_…`,
    scopes: row.scopes,
    folderIds: row.folderIds,
    rateLimitPerMin: row.rateLimitPerMin,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    lastUsedAt: row.lastUsedAt,
  };
}
