// Purpose: the signed-in user and how they signed in, resolved once per page render (React cache), so the portal
// layout and a page that both prefetch data share one session lookup.
import 'server-only'
import { cache } from 'react'
import { auth } from '@/server/auth'
import { requireSessionUser } from '@/server/api/actor'

/** Throws like requireSessionUser (signed out, suspended, not approved); callers treat any throw as "no prefetch". */
export const getPageSession = cache(async () => {
  const session = await auth()
  const user = await requireSessionUser()
  return { user, signIn: session?.user }
})
