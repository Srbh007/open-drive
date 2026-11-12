// Purpose: sign-in page; after Google sign-in the user returns to the page they first asked for.
import { DEMO_LOGIN_ENABLED, signIn } from "@/server/auth"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ClearSavedData } from "@/components/pwa/ClearSavedData"

// Demo users created by `pnpm demo` (scripts/demo.ts); "owner" is resolved by the server, never here.
const DEMO_ACCOUNTS = [
  { email: "owner", label: "Demo sign-in: Owner" },
  { email: "editor.demo@example.com", label: "Demo sign-in: Editor (whole Drives)" },
  { email: "ravi.freelancer@example.com", label: "Demo sign-in: Folder access only (Ravi)" },
  { email: "new.member@example.com", label: "Demo sign-in: New member (waiting for approval)" },
]

// Only same-site paths: "/x" yes; "//evil.com", "/\evil.com" and absolute URLs never (open-redirect guard).
function safeReturnPath(from: string | string[] | undefined): string {
  const value = Array.isArray(from) ? from[0] : from
  return value && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\") ? value : "/"
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
  const redirectTo = safeReturnPath((await searchParams).from)
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <ClearSavedData />
      <Card className="w-full max-w-sm">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">Open Drive</CardTitle>
          <CardDescription>Sign in to access the portal</CardDescription>
        </CardHeader>
        <CardContent>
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
