// Purpose: password hashing for email sign-in — scrypt with a random salt, timing-safe verify (no extra package).
import 'server-only'
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto'
import { z } from 'zod'

export const PasswordSchema = z.string().min(8, 'Use at least 8 characters').max(200)

const N = 16384
const R = 8
const P = 1
const KEY_LEN = 64

function scrypt(password: string, salt: Buffer, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => scryptCb(password, salt, KEY_LEN, opts, (err, key) => (err ? reject(err) : resolve(key))))
}

/** Self-describing hash `scrypt$N$r$p$salt$hash`, so cost can be raised later without breaking old hashes. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await scrypt(password, salt, { N, r: R, p: P })
  return ['scrypt', N, R, P, salt.toString('base64url'), key.toString('base64url')].join('$')
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, r, p, saltPart, hashPart] = stored.split('$')
  if (kind !== 'scrypt' || !saltPart || !hashPart) return false
  const expected = Buffer.from(hashPart, 'base64url')
  const key = await scrypt(password, Buffer.from(saltPart, 'base64url'), { N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 })
  return key.length === expected.length && timingSafeEqual(key, expected)
}
