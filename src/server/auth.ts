// Purpose: Auth.js v5 Google sign-in; first sign-in creates a pending user, OWNER_EMAIL becomes the owner (prd F1).
import 'server-only'
import NextAuth from "next-auth"
import Google from "next-auth/providers/google"
import Credentials from "next-auth/providers/credentials"
import { env } from "@/env"
import { db } from "@/server/db"
import { users } from "@/server/db/schema"
import { eq } from "drizzle-orm"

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

/** The single owner rule (server-only): a Google-verified address equal to OWNER_EMAIL. */
function isOwnerEmail(email: string, verified: boolean): boolean {
  return verified && email.toLowerCase() === env.OWNER_EMAIL.toLowerCase()
}

const demoProvider = Credentials({
  id: "demo",
  name: "Demo",
  credentials: { email: { label: "Email", type: "email" } },
  async authorize(credentials) {
    if (!DEMO_LOGIN_ENABLED) return null
    // "owner" is resolved here on the server, so no page ever needs to know the owner's address.
    const raw = typeof credentials?.email === "string" ? credentials.email.toLowerCase() : ""
    const email = raw === "owner" ? env.OWNER_EMAIL.toLowerCase() : raw
    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1)
    // Only seeded demo accounts; a real account (real Google sub) can never be entered without Google.
    return user && user.googleSub.startsWith("demo-") ? { id: user.id, email: user.email, name: user.name, status: user.status } : null
  },
})

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    ...(DEMO_LOGIN_ENABLED ? [demoProvider] : []),
    Google({
      clientId: env.AUTH_GOOGLE_ID,
      clientSecret: env.AUTH_GOOGLE_SECRET,
      authorization: {
        params: {
          scope: "openid email profile"
        }
      }
    }),
  ],
  session: { strategy: "jwt" },
  callbacks: {
    async signIn({ user, profile, account }) {
      // Demo users already exist in the demo database; authorize() found them and set user.id.
      if (account?.provider === "demo") return DEMO_LOGIN_ENABLED && Boolean(user.id)
      if (!profile?.sub || !profile.email) {
        return false
      }

      const existingUsers = await db.select().from(users).where(eq(users.googleSub, profile.sub)).limit(1)
      let dbUser = existingUsers[0]

      if (!dbUser) {
        const isOwner = isOwnerEmail(profile.email, profile.email_verified === true)
        const [newUser] = await db.insert(users).values({
          googleSub: profile.sub,
          email: profile.email.toLowerCase(),
          name: profile.name || profile.email.split('@')[0],
          image: profile.picture,
          role: isOwner ? "owner" : "viewer",
          status: isOwner ? "approved" : "pending",
        }).returning()
        dbUser = newUser
      } else {
        // OWNER_EMAIL is promoted on every sign-in, so an owner who signed in before OWNER_EMAIL was set
        // (and was saved as a pending viewer) is never locked out of their own portal.
        const isOwner = isOwnerEmail(profile.email, profile.email_verified === true)
        const ownerFix = isOwner && (dbUser.role !== "owner" || dbUser.status !== "approved")
          ? { role: "owner" as const, status: "approved" as const, approvedAt: new Date() }
          : {}
        if (ownerFix.role || dbUser.name !== profile.name || dbUser.image !== profile.picture) {
          const [updated] = await db.update(users)
            .set({ name: profile.name || dbUser.name, image: profile.picture || dbUser.image, ...ownerFix })
            .where(eq(users.id, dbUser.id))
            .returning()
          dbUser = updated
        }
      }

      user.id = dbUser.id
      return true
    },
    async jwt({ token, user }) {
      if (user?.id) {
        token.id = user.id
        token.statusCheckedAt = 0
      }
      // Page redirects (pending/suspended) re-check the status at most once a minute instead of on every
      // request; every API call still re-reads the user row, so access to data changes immediately (prd F27).
      const checkedAt = typeof token.statusCheckedAt === "number" ? token.statusCheckedAt : 0
      const stale = Date.now() - checkedAt > STATUS_TTL_MS
      if (token.id && stale) {
        const [dbUser] = await db.select({ status: users.status }).from(users).where(eq(users.id, token.id as string)).limit(1)
        if (dbUser) token.status = dbUser.status
        token.statusCheckedAt = Date.now()
      }
      return token
    },
    async session({ session, token }) {
      if (token?.id) {
        session.user.id = token.id as string
        session.user.status = token.status as "pending" | "approved" | "suspended"
      }
      return session
    }
  }
})
