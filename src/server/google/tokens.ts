// Purpose: Google access tokens — cached encrypted in the TTL store (memory → Postgres → refresh) per Drive (OD-130).
import 'server-only'
import { env } from '@/env'
import { db } from '@/server/db'
import { driveAccounts } from '@/server/db/schema'
import { eq } from 'drizzle-orm'
import { encrypt, decrypt } from '@/server/crypto'
import { cacheGetOrLoad, cacheDelete } from '@/server/ttl-cache'

/** Cached access token for a Drive (memory → Postgres → Google refresh), single-flight per Drive. */
export async function getAccessToken(driveAccountId: string): Promise<string> {
  const cacheKey = `drive:${driveAccountId}:at`
  // Single-flight: concurrent cold misses share one Google refresh; the stored value stays encrypted at rest.
  const cached = await cacheGetOrLoad(cacheKey, () => refreshAccessToken(driveAccountId, cacheKey))
  return decrypt(cached)
}

/** Drops the cached token (disconnect, invalid_grant). */
export async function forgetAccessToken(driveAccountId: string): Promise<void> {
  await cacheDelete(`drive:${driveAccountId}:at`)
}

/** Refreshes at Google's token endpoint and returns the access token encrypted with its TTL; runs only on a cache miss. */
async function refreshAccessToken(driveAccountId: string, cacheKey: string): Promise<{ value: string; ttlSeconds: number }> {
  const [account] = await db.select().from(driveAccounts).where(eq(driveAccounts.id, driveAccountId)).limit(1)
  if (!account) throw new Error('Drive account not found')
  if (account.status === 'reconnect') throw new Error('Drive account needs reconnection')

  const refreshToken = decrypt(account.refreshTokenEnc)

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.AUTH_GOOGLE_ID,
      client_secret: env.AUTH_GOOGLE_SECRET,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  })

  const json = (await res.json()) as { access_token?: string; expires_in?: number; error?: string } // Google token endpoint shape

  if (!res.ok) {
    if (json.error === 'invalid_grant') {
      await db.update(driveAccounts).set({ status: 'reconnect' }).where(eq(driveAccounts.id, driveAccountId))
      await cacheDelete(cacheKey)
      throw new Error('invalid_grant: Drive account needs reconnection')
    }
    throw new Error(`Failed to refresh token: ${json.error}`)
  }

  if (!json.access_token) throw new Error('Failed to refresh token: no access_token')
  // Encrypt at rest (OD-130); shave 5 minutes off Google's expiry with a 60 s floor so we never serve a stale token.
  return { value: encrypt(json.access_token), ttlSeconds: Math.max((json.expires_in ?? 0) - 300, 60) }
}
