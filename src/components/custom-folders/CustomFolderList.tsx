"use client"
// Purpose: /custom — the caller's top-level custom folders (OD-137 D1) as tiles, with "New custom folder".
import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { FolderPlus, Layers } from "lucide-react"
import { Button } from "@/components/ui/button"
import { errorMessage } from "@/lib/api-client"
import { MSG } from "@/lib/messages"
import { CustomFolderNameDialog } from "./CustomFolderDialogs"
import { useCustomFolderMutations, useCustomFolders } from "./use-custom-folders"

export function CustomFolderList() {
  const router = useRouter()
  const folders = useCustomFolders()
  const { create } = useCustomFolderMutations()
  const [creating, setCreating] = React.useState(false)
  return (
    <div className="flex flex-col gap-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{MSG.customFolders}</h1>
        <Button type="button" onClick={() => setCreating(true)}><FolderPlus aria-hidden /> {MSG.customFolderNew}</Button>
      </div>
      <p className="text-sm text-muted-foreground">{MSG.customFolderHint}</p>
      {folders.isError && (
        <div role="alert" className="flex items-center gap-3 text-sm">
          <span>{errorMessage(folders.error)}</span>
          <Button size="sm" variant="outline" onClick={() => void folders.refetch()}>{MSG.retry}</Button>
        </div>
      )}
      {!folders.data && !folders.isError && <div className="h-16 animate-pulse rounded-md bg-muted" aria-hidden />}
      {folders.data?.length === 0 && <p className="py-12 text-center text-muted-foreground">{MSG.customFolderEmpty}</p>}
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {folders.data?.map((f) => (
          <li key={f.id}>
            <Link href={`/custom/${f.id}`} className="od-item od-focus flex items-center gap-3 rounded-md border border-border p-3">
              <Layers className="h-8 w-8 shrink-0 text-folder-tab" aria-hidden />
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-foreground">{f.name}</span>
                <span className="truncate text-xs text-muted-foreground">{MSG.customFolderSpreadOver(f.driveCount)}</span>
              </span>
            </Link>
          </li>
        ))}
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
