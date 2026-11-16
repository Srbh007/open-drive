// Purpose: shared frame for the public Privacy Policy and Terms pages (no sign-in needed; Google OAuth review).
import type { ReactNode } from "react"
import Link from "next/link"

export const LEGAL_UPDATED = "16 November 2026"

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="min-h-screen bg-background px-4 py-10 text-foreground">
      <article className="mx-auto max-w-3xl space-y-6 leading-relaxed [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_a]:underline">
        <header className="space-y-1">
          <p className="text-sm text-muted-foreground">Open Drive</p>
          <h1 className="text-3xl font-bold">{title}</h1>
          <p className="text-sm text-muted-foreground">Last updated: {LEGAL_UPDATED}</p>
        </header>
        {children}
        <footer className="border-t border-border pt-6 text-sm text-muted-foreground">
          <Link href="/privacy">Privacy Policy</Link> · <Link href="/terms">Terms of Service</Link> · <Link href="/login">Sign in</Link>
        </footer>
      </article>
    </main>
  )
}

/** Contact line: CONTACT_EMAIL when set, otherwise the person who invited you. */
export function ContactLine({ email }: { email?: string }) {
  return email ? (
    <p>Questions or requests: <a href={`mailto:${email}`}>{email}</a>.</p>
  ) : (
    <p>Questions or requests: contact the owner of this Open Drive installation (the person who invited you).</p>
  )
}
