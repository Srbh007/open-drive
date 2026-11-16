// Purpose: sign-in page; after Google sign-in the user returns to the page they first asked for.
import { AuthError } from "next-auth"
import { redirect } from "next/navigation"
import { DEMO_LOGIN_ENABLED, signIn } from "@/server/auth"
import { Input } from "@/components/ui/input"
import { MSG } from "@/lib/messages"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ClearSavedData } from "@/components/pwa/ClearSavedData"
import Link from "next/link"

// Demo users created by `pnpm demo` (scripts/demo.ts); "owner" is resolved by the server, never here.
const DEMO_ACCOUNTS = [
  { email: "owner", label: "Demo sign-in: Owner" },
  { email: "admin.demo@example.com", label: "Demo sign-in: Admin (Marketing team)" },
  { email: "editor.demo@example.com", label: "Demo sign-in: User (own Drive + grants)" },
  { email: "ravi.freelancer@example.com", label: "Demo sign-in: Folder access only (Ravi)" },
  { email: "new.member@example.com", label: "Demo sign-in: New member (waiting for approval)" },
]

// Only same-site paths: "/x" yes; "//evil.com", "/\evil.com" and absolute URLs never (open-redirect guard).
function safeReturnPath(from: string | string[] | undefined): string {
  const value = Array.isArray(from) ? from[0] : from
  return value && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\") ? value : "/"
}

// signIn() throws on failure: a wrong login goes back to /login with an error; anything else (incl. redirect's own throw) is re-thrown.
async function passwordLogin(redirectTo: string, mode: "signin" | "register", form: FormData): Promise<void> {
  "use server"
  try {
    await signIn("password", { email: String(form.get("email") ?? ""), password: String(form.get("password") ?? ""), name: String(form.get("name") ?? ""), mode, redirectTo })
  } catch (err) {
    if (err instanceof AuthError) redirect(`/login?error=CredentialsSignin&from=${encodeURIComponent(redirectTo)}`)
    throw err
  }
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ from?: string | string[]; error?: string | string[] }> }) {
  const params = await searchParams
  const redirectTo = safeReturnPath(params.from)
  const failed = Boolean(params.error)
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <ClearSavedData />
      <Card className="w-full max-w-sm">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">Open Drive</CardTitle>
          <CardDescription>Sign in to access the portal</CardDescription>
        </CardHeader>
        <CardContent>
          {failed && <p role="alert" className="mb-3 rounded-md border border-danger/40 bg-danger/10 p-2 text-sm">{MSG.loginFailed}</p>}
          <form className="mb-4 flex flex-col gap-2">
            <Input name="email" type="email" required autoComplete="email" aria-label={MSG.loginEmail} placeholder={MSG.loginEmail} />
            <Input name="password" type="password" required minLength={8} autoComplete="current-password" aria-label={MSG.loginPassword} placeholder={MSG.loginPassword} />
            <Input name="name" type="text" autoComplete="name" aria-label={MSG.loginName} placeholder={MSG.loginName} />
            <Button type="submit" formAction={passwordLogin.bind(null, redirectTo, "signin")}>{MSG.loginSignIn}</Button>
            <Button type="submit" variant="outline" formAction={passwordLogin.bind(null, redirectTo, "register")}>{MSG.loginRegister}</Button>
            <p className="text-xs text-muted-foreground">{MSG.loginPasswordHint}</p>
          </form>
          <form
            action={async () => {
              "use server"
              await signIn("google", { redirectTo })
            }}
          >
            <Button type="submit" className="w-full">
              Continue with Google
            </Button>
          </form>
          <p className="mt-4 text-center text-sm text-muted-foreground">
            Uses your email and profile to set up your account.
          </p>
          <p className="mt-2 text-center text-xs text-muted-foreground">
            <Link href="/privacy" className="underline">Privacy Policy</Link> · <Link href="/terms" className="underline">Terms of Service</Link>
          </p>
          {DEMO_LOGIN_ENABLED && (
            <div className="mt-6 border-t border-border pt-4">
              <p className="mb-2 text-center text-xs font-semibold text-warning">Local demo only — not available on the live site</p>
              {DEMO_ACCOUNTS.map((a) => (
                <form
                  key={a.email}
                  className="mb-2"
                  action={async () => {
                    "use server"
                    await signIn("demo", { email: a.email, redirectTo })
                  }}
                >
                  <Button type="submit" variant="outline" className="w-full justify-start">
                    {a.label}
                  </Button>
                </form>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
