import { type DefaultSession } from "next-auth"


declare module "next-auth" {
  interface Session {
    user: {
      id: string
      status: "pending" | "approved" | "suspended"
      /** users.session_version when this session was issued */
      sv: number
      /** How this session signed in; missing on sessions issued before this field existed. */
      via?: "google" | "password" | "demo"
      /** When this session signed in (ms); a Google sign-in counts as proof only for a short while. */
      viaAt?: number
    } & DefaultSession["user"]
  }

  interface User {
    id: string
    status: "pending" | "approved" | "suspended"
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string
    status: "pending" | "approved" | "suspended"
    /** When the status was last read from the database (ms); see STATUS_TTL_MS in src/server/auth.ts. */
    statusCheckedAt?: number
    /** users.session_version at sign-in; a newer value in the database ends this session. */
    sv?: number
    /** How this session signed in, set once in the jwt callback at sign-in (src/server/auth.ts). */
    via?: "google" | "password" | "demo"
    /** When the sign-in that set `via` happened (ms). */
    viaAt?: number
  }
}
