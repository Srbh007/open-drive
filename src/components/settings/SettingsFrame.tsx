"use client"
// Purpose: Settings page frame — title, General · API keys · Webhooks tabs, and the admin-only gate.
import Link from "next/link"
import { usePathname } from "next/navigation"
import { isAdminRole, useMe } from "@/components/explorer/use-explorer-data"
import { cn } from "@/lib/utils"

const TABS = [
  { href: "/settings", label: "General" },
  { href: "/settings/api-keys", label: "API keys" },
  { href: "/settings/webhooks", label: "Webhooks" },
  { href: "/settings/appearance", label: "Appearance" },
]

export function SettingsFrame({ title, children, adminOnly = true, tabs = true }: { title: string; children: React.ReactNode; adminOnly?: boolean; tabs?: boolean }) {
  const pathname = usePathname()
  const { data: me, isLoading } = useMe()
  const admin = isAdminRole(me?.role)
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 sm:p-6">
      <h1 className="text-xl font-semibold">{title}</h1>
      {admin && tabs && (
        <nav aria-label="Settings sections" className="flex gap-1 overflow-x-auto border-b border-border">
          {TABS.map((t) => (
            <Link
              key={t.href}
              href={t.href}
              aria-current={pathname === t.href ? "page" : undefined}
              className={cn("od-focus -mb-px border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground hover:text-foreground", pathname === t.href && "border-primary text-foreground")}
            >
              {t.label}
            </Link>
          ))}
        </nav>
      )}
      {isLoading ? (
        <div className="h-32 animate-pulse rounded-md bg-muted" aria-busy="true" />
      ) : adminOnly && !admin ? (
        <p className="rounded-md border border-border p-4 text-muted-foreground">Only the owner and admins can open this page.</p>
      ) : (
        children
      )}
    </div>
  )
}
