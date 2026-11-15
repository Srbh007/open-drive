// Purpose: the single owner rule (server-only) — an address listed in OWNER_EMAILS (docs/spec-v3-access.md §7).
import 'server-only'
import { env } from '@/env'

/** Parsed per call (cheap) so tests can stub OWNER_EMAILS; never exposed to pages or the client. */
export function ownerEmails(): string[] {
  return (env.OWNER_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
}

export function isOwnerEmail(email: string): boolean {
  return ownerEmails().includes(email.trim().toLowerCase())
}
