"use client"
// Purpose: the address row — Back/Forward/Up/Refresh, breadcrumb (or editable path with Ctrl+L) and the search box.
import * as React from "react"
import { useRouter } from "next/navigation"
import { useQueryClient } from "@tanstack/react-query"
import { ArrowLeft, ArrowRight, ArrowUp, Menu, RotateCw } from "lucide-react"
import { cn } from "@/lib/utils"
import { useExplorerStore } from "./store"
import { Breadcrumb } from "./Breadcrumb"
import { PathEditor } from "./PathEditor"
import { SearchBox } from "./SearchBox"
import type { Place } from "./use-place"

function NavButton({ label, onClick, disabled, children, className }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode; className?: string }) {
  return (
    <button type="button" className={cn("od-toolbar-btn od-focus w-8 justify-center px-0", className)} aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  )
}

export function AddressBar({ place }: { place: Place }) {
  const router = useRouter()
  const qc = useQueryClient()
  const history = useExplorerStore((s) => s.history)
  const editing = useExplorerStore((s) => s.editingAddress)
  const setEditing = useExplorerStore((s) => s.setEditingAddress)
  const setNavOpen = useExplorerStore((s) => s.setNavOpen)
  const canBack = history.index > 0
  const canForward = history.index < history.entries.length - 1

  return (
    <div className="flex h-12 shrink-0 items-center gap-1 border-b border-border bg-muted px-2">
      <button type="button" className="od-toolbar-btn od-focus w-8 justify-center px-0 min-[1025px]:hidden" aria-label="Open navigation pane" title="Navigation pane" onClick={() => setNavOpen(true)}>
        <Menu className="h-4 w-4" aria-hidden />
      </button>
      <NavButton label="Back (Alt+Left Arrow)" disabled={!canBack} onClick={() => router.back()}>
        <ArrowLeft className="h-4 w-4" aria-hidden />
      </NavButton>
      <NavButton label="Forward (Alt+Right Arrow)" className="hidden sm:inline-flex" disabled={!canForward} onClick={() => router.forward()}>
        <ArrowRight className="h-4 w-4" aria-hidden />
      </NavButton>
      <NavButton label="Up (Alt+Up Arrow)" disabled={!place.upHref} onClick={() => place.upHref && router.push(place.upHref)}>
        <ArrowUp className="h-4 w-4" aria-hidden />
      </NavButton>
      <NavButton label="Refresh" className="hidden sm:inline-flex" onClick={() => void qc.invalidateQueries()}>
        <RotateCw className="h-4 w-4" aria-hidden />
      </NavButton>
      <div className="ml-1 flex h-8 min-w-0 flex-1 items-center rounded-md border border-border bg-card">
        {editing ? <PathEditor place={place} onDone={() => setEditing(false)} /> : <Breadcrumb place={place} onEdit={() => setEditing(true)} />}
      </div>
      <SearchBox place={place} />
    </div>
  )
}
