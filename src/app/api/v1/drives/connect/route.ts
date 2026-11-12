// Purpose: GET /api/v1/drives/connect — start Google consent (PKCE + state in httpOnly cookies).
import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { env } from '@/env'
import { defineRoute } from '@/server/api/route'
import { getDriveConsentUrl } from '@/server/google/oauth'
import { newConnectChallenge } from '@/server/services/drives'

const COOKIE = { httpOnly: true, secure: env.NODE_ENV === 'production', sameSite: 'lax' as const, maxAge: 600, path: '/api/v1/drives/connect' }

export const GET = defineRoute({
  auth: 'session',
  role: 'admin',
  handler: async () => {
    const { state, verifier, challenge } = newConnectChallenge()
    const store = await cookies()
    store.set('drive_connect_state', state, COOKIE)
    store.set('drive_connect_verifier', verifier, COOKIE)
    return NextResponse.redirect(getDriveConsentUrl(state, challenge))
  },
})
