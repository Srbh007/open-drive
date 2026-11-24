// Purpose: Auth.js v5 sign-in — Google and email + password on one account (docs/spec-v3-access.md §7).
// New accounts wait for approval; OWNER_EMAILS addresses become the owner (decided only here and in auth-credentials).
import 'server-only'
import NextAuth from "next-auth"
import Google from "next-auth/providers/google"
import Credentials from "next-auth/providers/credentials"
import { env } from "@/env"
import { db } from "@/server/db"
import { users } from "@/server/db/schema"
import { eq } from "drizzle-orm"
import { ownerEmails } from "@/server/owner"
import { passwordSignIn } from "@/server/services/auth-credentials"
import { upsertGoogleUser } from "@/server/services/google-users"
import { loadUserRow } from "@/server/user-cache"

/**
 * Local demo sign-in (no Google) for `pnpm demo`: needs DEMO_LOGIN=1, a localhost app URL and not Vercel.
 * Even then it only signs in accounts the demo script created (google_sub "demo-*"), never a real Google user,
 * and `pnpm demo` listens on 127.0.0.1 only, so other machines on the network cannot reach it.
 */
export const DEMO_LOGIN_ENABLED =
  env.DEMO_LOGIN === "1" &&
  /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(env.NEXT_PUBLIC_APP_URL) && // never on a real domain
  !env.VERCEL // never on Vercel, whatever the other settings say

const STATUS_TTL_MS = 60_000


const demoProvider = Credentials({
  id: "demo",
  name: "Demo",
  credentials: { email: { label: "Email", type: "email" } },
  async authorize(credentials) {
    if (!DEMO_LOGIN_ENABLED) return null
    // "owner" is resolved here on the server, so no page ever needs to know the owner's address.
    const raw = typeof credentials?.email === "string" ? credentials.email.toLowerCase() : ""
    const email = raw === "owner" ? (ownerEmails()[0] ?? "") : raw
    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1)
    // Only seeded demo accounts; a real account (real Google sub) can never be entered without Google.
    return user && user.googleSub?.startsWith("demo-") ? { id: user.id, email: user.email, name: user.name, status: user.status } : null
  },
})

function clientIp(request: Request | undefined): string {
  return request?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request?.headers.get("x-real-ip") || "unknown"
}

const passwordProvider = Credentials({
  id: "password",
  name: "Email and password",
  credentials: { email: {}, password: {}, mode: {}, name: {} },
  async authorize(credentials, request) {
    const user = await passwordSignIn(credentials, clientIp(request))
    return user ? { id: user.id, email: user.email, name: user.name, status: user.status } : null
  },
})

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    ...(DEMO_LOGIN_ENABLED ? [demoProvider] : []),
    passwordProvider,
    Google({
      clientId: env.AUTH_GOOGLE_ID,
      clientSecret: env.AUTH_GOOGLE_SECRET,
      authorization: { params: { scope: "openid email profile" } },
    }),
  ],
  session: { strategy: "jwt" },
  callbacks: {
    async signIn({ user, profile, account }) {
      // Demo and password accounts were found or created in authorize(), which set user.id.
      if (account?.provider === "demo") return DEMO_LOGIN_ENABLED && Boolean(user.id)
      if (account?.provider === "password") return Boolean(user.id)
      if (!profile?.sub || !profile.email) return false
      const dbUser = await upsertGoogleUser({
        sub: profile.sub,
        email: profile.email,
        verified: profile.email_verified === true,
        name: profile.name,
        picture: typeof profile.picture === "string" ? profile.picture : null,
      })
      if (!dbUser) return false
      user.id = dbUser.id
      return true
    },
    async jwt({ token, user, account }) {
      if (user?.id) {
        token.id = user.id
        token.statusCheckedAt = 0
        token.sv = -1 // filled from the database just below
      }
      // Set once at sign-in and kept: a Google session may set a new password without the old one (owner decision D4).
      if (account) {
        token.via = account.provider === "google" ? "google" : account.provider === "password" ? "password" : "demo"
        token.viaAt = Date.now() // only a recent Google sign-in counts as proof (GOOGLE_REAUTH_MS in auth-credentials.ts)
      }
      // Page redirects (pending/suspended) re-check the status at most once a minute instead of on every
      // request; API calls read the user row (10 s cache), so access changes apply within seconds.
      const checkedAt = typeof token.statusCheckedAt === "number" ? token.statusCheckedAt : 0
      const stale = Date.now() - checkedAt > STATUS_TTL_MS
      if (token.id && stale) {
        // Same 10 s cached row requireSessionUser reads, so an API call loads the user once, not twice.
        const dbUser = await loadUserRow(token.id as string) // token.id is set only from our own user ids above
        if (!dbUser) return null
        if (token.sv === -1) token.sv = dbUser.sessionVersion
        if (token.sv !== dbUser.sessionVersion) return null // password changed or Google linked since this token was issued: sign out
        token.status = dbUser.status
        token.statusCheckedAt = Date.now()
      }
      return token
    },
    async session({ session, token }) {
      if (token?.id) {
        session.user.id = token.id as string // set by the jwt callback from our users table
        session.user.status = token.status as "pending" | "approved" | "suspended" // copied from users.status
        session.user.sv = typeof token.sv === "number" ? token.sv : -1
        if (token.via === "google" || token.via === "password" || token.via === "demo") session.user.via = token.via // set in jwt above
        if (typeof token.viaAt === "number") session.user.viaAt = token.viaAt
      }
      return session
    },
  },
})
