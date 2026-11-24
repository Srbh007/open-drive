// Purpose: page-level redirects (login, pending, suspended). API routes enforce their own auth and return JSON.
import { NextResponse } from "next/server"
import { auth } from "@/server/auth"

// Exact public page prefixes; everything else needs a signed-in, approved user.
const PUBLIC_PREFIXES = ["/s/", "/i/", "/r/", "/d/"]
// /privacy and /terms must open without sign-in: Google's OAuth review and the consent screen link to them.
const PUBLIC_PATHS = new Set(["/login", "/offline", "/privacy", "/terms", "/manifest.webmanifest", "/robots.txt", "/sw.js"])

function isPublic(pathname: string): boolean {
  return PUBLIC_PATHS.has(pathname) || PUBLIC_PREFIXES.some((p) => pathname.startsWith(p)) || pathname.startsWith("/icons/")
}

export default auth((req) => {
  const { nextUrl } = req
  // Existence-only checks can pass an empty session (next-auth advisory); require a user id.
  const userId = req.auth?.user?.id
  const isLoggedIn = typeof userId === "string" && userId.length > 0

  if (isPublic(nextUrl.pathname)) {
    if (isLoggedIn && nextUrl.pathname === "/login") return NextResponse.redirect(new URL("/", nextUrl))
    return NextResponse.next()
  }

  if (!isLoggedIn) {
    const from = nextUrl.pathname + nextUrl.search
    return NextResponse.redirect(new URL(`/login?from=${encodeURIComponent(from)}`, nextUrl))
  }

  const status = req.auth?.user?.status
  if (status === "suspended") {
    const res = NextResponse.redirect(new URL("/login", nextUrl))
    res.cookies.delete("authjs.session-token")
    res.cookies.delete("__Secure-authjs.session-token")
    return res
  }
  if (status === "pending" && nextUrl.pathname !== "/pending") return NextResponse.redirect(new URL("/pending", nextUrl))
  if (status === "approved" && nextUrl.pathname === "/pending") return NextResponse.redirect(new URL("/", nextUrl))
  return NextResponse.next()
})

// API routes, raw/signed downloads and static assets never run the auth middleware.
// Node.js runtime (stable in Next 15.5): the session check reads the user's status from Postgres.
export const config = {
  runtime: "nodejs",
  matcher: ["/((?!api|d/|r/|i/|_next/static|_next/image|favicon.ico|icons/|sw.js).*)"],
}
