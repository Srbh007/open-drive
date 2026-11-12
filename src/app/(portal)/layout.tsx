// Purpose: portal layout — every signed-in page sits inside the Windows 11 Explorer shell.
import { ReactNode, Suspense } from "react"
import { Toaster } from "@/components/ui/sonner"
import { Providers } from "@/components/Providers"
import { ExplorerShell, ShellSkeleton } from "@/components/explorer/ExplorerShell"

export default function PortalLayout({ children }: { children: ReactNode }) {
  return (
    <Providers>
      <Suspense fallback={<ShellSkeleton />}>
        <ExplorerShell>{children}</ExplorerShell>
      </Suspense>
      <Toaster />
    </Providers>
  )
}
