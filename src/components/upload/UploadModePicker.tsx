"use client"
// Purpose: OD-137 upload mode choice (project / custom folder / choose a Drive) and the custom-folder picker with inline create.
import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { formatBytes } from "@/lib/format"
import { MSG } from "@/lib/messages"
import type { CustomFolder, StoragePool } from "@/lib/types"
import { customFolderKeys } from "@/components/custom-folders/keys"
import { useCustomFolders } from "@/components/custom-folders/use-custom-folders"

export type UploadChoice = "whole" | "spread" | "manual"

const CHOICES: { value: UploadChoice; label: string; hint?: string }[] = [
  { value: "whole", label: MSG.uploadModeProject, hint: MSG.uploadModeProjectHint },
  { value: "spread", label: MSG.uploadModeSpread, hint: MSG.uploadModeSpreadHint },
  { value: "manual", label: MSG.uploadModeManual },
]

export function UploadModePicker({ value, onChange }: { value: UploadChoice; onChange: (v: UploadChoice) => void }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-semibold">{MSG.uploadModeLabel}</legend>
      {CHOICES.map((c) => (
        <label
          key={c.value}
          className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-md border p-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary ${
            value === c.value ? "border-primary bg-selected" : "border-border bg-card hover:bg-accent"
          }`}
        >
          <input
            type="radio"
            name="upload-mode"
            value={c.value}
            checked={value === c.value}
            onChange={() => onChange(c.value)}
            className="mt-1 h-4 w-4 accent-primary"
          />
          <span className="flex flex-col">
            <span className="text-sm font-medium">{c.label}</span>
            {c.hint && <span className="text-xs text-muted-foreground">{c.hint}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  )
}

/** Custom folder select plus "New custom folder" that creates one and selects it. */
export function CustomFolderPicker({ value, onChange }: { value: string | undefined; onChange: (id: string) => void }) {
  const qc = useQueryClient()
  const { data: folders = [], isLoading } = useCustomFolders()
  const [isCreating, setIsCreating] = React.useState(false)
  const [name, setName] = React.useState("")
  const [isBusy, setIsBusy] = React.useState(false)

  React.useEffect(() => {
    if (!value && folders.length > 0) onChange(folders[0].id)
  }, [folders, value, onChange])

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    setIsBusy(true)
    try {
      const created = await api.post<CustomFolder>(API.customFolders, { name: name.trim() })
      await qc.invalidateQueries({ queryKey: customFolderKeys.all })
      onChange(created.id)
      setName("")
      setIsCreating(false)
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setIsBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-56 flex-1 flex-col gap-1 text-sm font-medium">
          {MSG.uploadPickCustomFolder}
          <select
            className="od-focus h-11 rounded-md border border-border bg-card px-2 text-sm"
            value={value ?? ""}
            disabled={isLoading || folders.length === 0}
            onChange={(e) => onChange(e.target.value)}
          >
            {folders.length === 0 && <option value="">{MSG.customFolderNone}</option>}
            {folders.map((f) => (
              <option key={f.id} value={f.id}>{f.name}</option>
            ))}
          </select>
        </label>
        <Button type="button" variant="outline" className="h-11" aria-expanded={isCreating} onClick={() => setIsCreating((v) => !v)}>
          <Plus className="mr-2 h-4 w-4" aria-hidden /> {MSG.customFolderNew}
        </Button>
      </div>
      {isCreating && (
        <form className="flex flex-wrap items-center gap-2" onSubmit={create}>
          <Input
            autoFocus
            aria-label={MSG.customFolderName}
            placeholder={MSG.customFolderName}
            value={name}
            maxLength={255}
            onChange={(e) => setName(e.target.value)}
            className="h-11 min-w-56 flex-1"
          />
          <Button type="submit" className="h-11" disabled={isBusy || !name.trim()}>{MSG.customFolderCreate}</Button>
        </form>
      )}
    </div>
  )
}

/** Free space per pool Drive, so a person can see why a plan was refused. */
export function PoolFreeSpace({ pool }: { pool: StoragePool | undefined }) {
  if (!pool || pool.drives.length === 0) return null
  return (
    <div className="text-xs text-muted-foreground">
      <span className="font-medium">{MSG.uploadPoolFree}: </span>
      {pool.drives.map((d, i) => (
        <span key={d.id}>
          {i > 0 && " · "}
          {d.label}{d.freeBytes !== null ? ` ${MSG.freeSpace(formatBytes(d.freeBytes))}` : ""}
        </span>
      ))}
    </div>
  )
}
