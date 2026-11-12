// Purpose: short-lived HMAC-signed raw download links for social platforms (prd F16, docs/architecture.md §6).
import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { env } from '@/env'
import { AppError } from '@/server/api/errors'
import type { FileRow } from '@/server/access'
import { isGoogleNative } from '@/server/google/media'
import { urlFileName } from '@/server/services/share-links'

const KEY_ID = 1
const SIG_BYTES = 24
export const MIN_EXPIRY_S = 60
export const MAX_EXPIRY_S = 86_400
export const DEFAULT_EXPIRY_S = 3_600
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{28}\.[A-Za-z0-9_-]{32}$/

export const CreateSignedLinkSchema = z.object({
  expiresInSeconds: z.number().int().min(MIN_EXPIRY_S).max(MAX_EXPIRY_S).default(DEFAULT_EXPIRY_S),
})

function uuidToBytes(uuid: string): Buffer {
  return Buffer.from(uuid.replace(/-/g, ''), 'hex')
}

function bytesToUuid(bytes: Buffer): string {
  const h = bytes.toString('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

function sign(payload: Buffer): Buffer {
  return createHmac('sha256', env.DOWNLOAD_SIGNING_KEY).update(payload).digest().subarray(0, SIG_BYTES)
}

/** Token = base64url(fileId ‖ exp ‖ kid) + "." + base64url(HMAC); covers file id and expiry. */
export function createToken(fileId: string, expiresAt: Date): string {
  const payload = Buffer.alloc(21)
  uuidToBytes(fileId).copy(payload, 0)
  payload.writeUInt32BE(Math.floor(expiresAt.getTime() / 1000), 16)
  payload.writeUInt8(KEY_ID, 20)
  return `${payload.toString('base64url')}.${sign(payload).toString('base64url')}`
}

/** Returns the file id, or throws 403 for any malformed, tampered or expired token. */
export function verifyToken(token: string, now = Date.now()): string {
  const denied = new AppError('FORBIDDEN', 'This download link is invalid or has expired')
  // Strict alphabet and length first: base64url decoding silently skips stray characters.
  if (!TOKEN_PATTERN.test(token)) throw denied
  const [payloadPart, sigPart] = token.split('.')
  const payload = Buffer.from(payloadPart, 'base64url')
  const sig = Buffer.from(sigPart, 'base64url')
  if (payload.length !== 21 || sig.length !== SIG_BYTES || payload.readUInt8(20) !== KEY_ID) throw denied
  if (!timingSafeEqual(sig, sign(payload))) throw denied
  if (payload.readUInt32BE(16) * 1000 <= now) throw denied
  return bytesToUuid(payload.subarray(0, 16))
}

/** Raw link for a file the caller is already authorised for. */
export function createSignedLink(file: FileRow, expiresInSeconds: number) {
  if (file.isFolder) throw new AppError('UNPROCESSABLE', 'Folders cannot have download links')
  if (isGoogleNative(file)) throw new AppError('UNPROCESSABLE', 'Google Docs, Sheets and Slides cannot be downloaded raw; export them first')
  const expiresAt = new Date(Date.now() + expiresInSeconds * 1000)
  const url = `${env.NEXT_PUBLIC_APP_URL}/d/${createToken(file.id, expiresAt)}/${urlFileName(file)}`
  return { url, expiresAt: expiresAt.toISOString() }
}
