"use client"
// Purpose: the navigation pane's "Custom folders" group (OD-137 D1) — the caller's top-level custom folders and a
// "New custom folder" action. Rendering depends only on whether data is there, so server and first client render match.
import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { FolderPlus, Layers } from "lucide-react"
import { MSG } from "@/lib/messages"
import { cn } from "@/lib/utils"
import { CustomFolderNameDialog } from "./CustomFolderDialogs"
import { useCustomFolderMutations, useCustomFolders } from "./use-custom-folders"

const ROW = "od-focus od-touch flex h-8 items-center gap-2 rounded-sm px-2 text-sm text-foreground hover:bg-accent"

export function NavCustomFolders({ pathname }: { pathname: string }) {
  const router = useRouter()
  const folders = useCustomFolders()
  const { create } = useCustomFolderMutations()
  const [creating, setCreating] = React.useState(false)
  return (
    <div>
      <div className="flex items-center">
        <Link href="/custom" aria-current={pathname === "/custom" ? "page" : undefined} className={cn(ROW, "flex-1", pathname === "/custom" && "bg-selected")}>
          <Layers className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="flex-1 truncate">{MSG.customFolders}</span>
        </Link>
        <button type="button" className="od-toolbar-btn od-focus" aria-label={MSG.customFolderNew} title={MSG.customFolderNew} onClick={() => setCreating(true)}>
          <FolderPlus className="h-4 w-4" aria-hidden />
        </button>
      </div>
      {folders.isError && (
        <button type="button" className="mx-2 text-xs text-danger underline" onClick={() => void folders.refetch()}>{MSG.retry}</button>
      )}
      <ul aria-label={MSG.customFolders} className="pl-4">
        {folders.data?.map((f) => {
          const href = `/custom/${f.id}`
          const active = pathname === href || pathname.startsWith(`${href}/`)
          return (
            <li key={f.id}>
              <Link href={href} aria-current={active ? "page" : undefined} title={MSG.customFolderSpreadOver(f.driveCount)} className={cn(ROW, active && "bg-selected")}>
                <Layers className="h-4 w-4 shrink-0 text-folder-tab" aria-hidden />
                <span className="flex-1 truncate">{f.name}</span>
              </Link>
            </li>
          )
        })}
      </ul>
      <CustomFolderNameDialog
        open={creating}
        onOpenChange={setCreating}
        title={MSG.customFolderNew}
        submitLabel={MSG.customFolderCreate}
        onSubmit={async (name) => {
          const folder = await create.mutateAsync({ name })
          router.push(`/custom/${folder.id}`)
        }}
      />
    </div>
  )
}
