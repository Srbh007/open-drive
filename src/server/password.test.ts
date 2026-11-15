// @vitest-environment node
// Purpose: password hashing for email sign-in (docs/spec-v3-access.md §7) — format, verify, tampering.
import { describe, expect, it } from 'vitest'
import { hashPassword, verifyPassword, PasswordSchema } from './password'

describe('password hashing', () => {
  it('produces scrypt$N$r$p$salt$hash and never repeats for the same password', async () => {
    const a = await hashPassword('correct horse')
    const b = await hashPassword('correct horse')
    const parts = a.split('$')
    expect(parts.slice(0, 4)).toEqual(['scrypt', '16384', '8', '1'])
    expect(parts).toHaveLength(6)
    expect(Buffer.from(parts[4], 'base64url')).toHaveLength(16)
    expect(Buffer.from(parts[5], 'base64url')).toHaveLength(64)
    expect(a).not.toBe(b)
  })

  it('verifies the right password and rejects a wrong one', async () => {
    const h = await hashPassword('correct horse')
    expect(await verifyPassword('correct horse', h)).toBe(true)
    expect(await verifyPassword('wrong horse', h)).toBe(false)
  })

  it('rejects tampered or malformed hashes without throwing', async () => {
    const h = await hashPassword('correct horse')
    const parts = h.split('$')
    const flipped = parts[5].startsWith('A') ? `B${parts[5].slice(1)}` : `A${parts[5].slice(1)}`
    expect(await verifyPassword('correct horse', [...parts.slice(0, 5), flipped].join('$'))).toBe(false)
    expect(await verifyPassword('correct horse', [...parts.slice(0, 5), parts[5].slice(0, 20)].join('$'))).toBe(false)
    expect(await verifyPassword('correct horse', ['bcrypt', ...parts.slice(1)].join('$'))).toBe(false)
    expect(await verifyPassword('correct horse', 'garbage')).toBe(false)
    expect(await verifyPassword('correct horse', '')).toBe(false)
  })

  it('enforces length limits in PasswordSchema', () => {
    expect(PasswordSchema.safeParse('short').success).toBe(false)
    expect(PasswordSchema.safeParse('long enough').success).toBe(true)
    expect(PasswordSchema.safeParse('x'.repeat(201)).success).toBe(false)
  })
})
