"use client"
// Purpose: the command bar — New ▾ · Sync (OD-138) · Cut Copy Paste Rename Share ▾ Delete | Sort ▾ | View ▾ | … ▾ | Details.
// ≤ 1024 px the clipboard/share/delete buttons collapse into "…" (design.md §4).
import * as React from "react"
import { useTheme } from "next-themes"
import { ArrowDownUp, Check, ChevronDown, Ellipsis, LayoutGrid, PanelRight, Plus, Share2 } from "lucide-react"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, DropdownMenuLabel, DropdownMenuGroup } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import type { SortKey, ViewMode } from "@/lib/types"
import { CLIPBOARD_BUTTONS, COMMAND_ITEMS, MORE_MENU, NEW_MENU, SHARE_MENU } from "./command-items"
import type { CommandId } from "./commands"
import { useExplorer } from "./explorer-context"
import { useExplorerStore, VIEW_MODES } from "./store"
import { useFolderChain } from "./use-explorer-data"
import { selectedFolderZip, ZipMenuItem } from "@/components/custom-folders/ZipMenuItem"
import { SyncButton } from "@/components/sync/SyncButton"
import { VIEW_LABELS } from "./views/layout"

const MENU_CLASS = "w-60 shadow-menu"
const SORT_LABELS: Record<SortKey, string> = { name: "Name", modifiedAt: "Date modified", type: "Type", size: "Size" }
const THEMES = [{ id: "system", label: "System" }, { id: "light", label: "Light" }, { id: "dark", label: "Dark" }]

function CommandButton({ id, iconOnly }: { id: CommandId; iconOnly?: boolean }) {
  const { states, run } = useExplorer()
  const item = COMMAND_ITEMS[id]
  const state = states[id]
  const Icon = item.icon
  const label = state.label ?? item.label
  const tip = state.reason ?? (item.shortcut ? `${label} (${item.shortcut})` : label)
  return (
    <button type="button" className="od-toolbar-btn od-focus" aria-label={label} title={tip} aria-disabled={!state.enabled} onClick={() => run(id)}>
      <Icon className="h-4 w-4" aria-hidden />
      {!iconOnly && <span className="hidden xl:inline">{label}</span>}
    </button>
  )
}

export function CommandMenuItems({ ids }: { ids: readonly CommandId[] }) {
  const { states, run } = useExplorer()
  return ids.map((id) => {
    const item = COMMAND_ITEMS[id]
    const state = states[id]
    const Icon = item.icon
    if (id === "socialSetup" && !state.enabled) return null
    return (
      <DropdownMenuItem key={id} disabled={!state.enabled} title={state.reason} onClick={() => run(id)}>
        <Icon aria-hidden /> <span className="flex-1">{state.label ?? item.label}</span>
        {item.shortcut && <span className="text-xs text-muted-foreground">{item.shortcut}</span>}
      </DropdownMenuItem>
    )
  })
}

function Menu({ label, icon, children, showLabel = true, className }: { label: string; icon: React.ReactNode; children: React.ReactNode; showLabel?: boolean; className?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn("od-toolbar-btn od-focus", className)} aria-label={label} title={label}>
        {icon}
        {showLabel && <span className="hidden md:inline">{label}</span>}
        {showLabel && <ChevronDown className="h-3 w-3 text-muted-foreground" aria-hidden />}
      </DropdownMenuTrigger>
      <DropdownMenuContent className={MENU_CLASS}>{children}</DropdownMenuContent>
    </DropdownMenu>
  )
}

export function SortMenuItems() {
  const sort = useExplorerStore((s) => s.sort)
  const setSort = useExplorerStore((s) => s.setSort)
  return (
    <>
      {(Object.keys(SORT_LABELS) as SortKey[] /* SORT_LABELS is keyed by SortKey */).map((key) => (
        <DropdownMenuItem key={key} onClick={() => setSort(key, sort.key === key ? sort.dir : undefined)}>
          <Check className={cn(sort.key !== key && "invisible")} aria-hidden /> {SORT_LABELS[key]}
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
      {(["asc", "desc"] as const).map((dir) => (
        <DropdownMenuItem key={dir} onClick={() => setSort(sort.key, dir)}>
          <Check className={cn(sort.dir !== dir && "invisible")} aria-hidden /> {dir === "asc" ? "Ascending" : "Descending"}
        </DropdownMenuItem>
      ))}
    </>
  )
}

export function ViewMenuItems() {
  const view = useExplorerStore((s) => s.view)
  const setView = useExplorerStore((s) => s.setView)
  const { theme, setTheme } = useTheme()
  return (
    <>
      {VIEW_MODES.map((mode: ViewMode) => (
        <DropdownMenuItem key={mode} onClick={() => setView(mode)}>
          <Check className={cn(view !== mode && "invisible")} aria-hidden /> {VIEW_LABELS[mode]}
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        {THEMES.map((t) => (
          <DropdownMenuItem key={t.id} onClick={() => setTheme(t.id)}>
            <Check className={cn(theme !== t.id && "invisible")} aria-hidden /> {t.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuGroup>
    </>
  )
}

/** ZIP of the one selected folder, else of the open folder (not a Drive root or search results) — OD-137 D7. */
function ZipCommand() {
  const { selected, location } = useExplorer()
  const { data: path } = useFolderChain(location.folderId)
  const current = path?.crumbs.at(-1)
  const here = location.folderId && !location.query && current?.id === location.folderId ? { kind: "folder" as const, id: current.id, name: current.name } : null
  return <ZipMenuItem target={selectedFolderZip(selected) ?? (selected.length === 0 ? here : null)} />
}

export function CommandBar() {
  const detailsOpen = useExplorerStore((s) => s.detailsOpen)
  const toggleDetails = useExplorerStore((s) => s.toggleDetails)
  return (
    <div role="toolbar" aria-label="Commands" className="flex h-12 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border bg-muted px-2">
      <Menu label="New" icon={<Plus className="h-4 w-4" aria-hidden />}>
        <CommandMenuItems ids={NEW_MENU} />
      </Menu>
      <SyncButton />
      <span className="mx-1 h-6 w-px shrink-0 bg-border" aria-hidden />
      <div className="hidden items-center gap-0.5 min-[1025px]:flex">
        {CLIPBOARD_BUTTONS.map((id) => <CommandButton key={id} id={id} iconOnly />)}
        <Menu label="Share" icon={<Share2 className="h-4 w-4" aria-hidden />} showLabel={false}>
          <CommandMenuItems ids={SHARE_MENU} />
        </Menu>
        <CommandButton id="delete" iconOnly />
        <span className="mx-1 h-6 w-px shrink-0 bg-border" aria-hidden />
      </div>
      <Menu label="Sort" icon={<ArrowDownUp className="h-4 w-4" aria-hidden />}>
        <SortMenuItems />
      </Menu>
      <Menu label="View" icon={<LayoutGrid className="h-4 w-4" aria-hidden />}>
        <ViewMenuItems />
      </Menu>
      <Menu label="See more" icon={<Ellipsis className="h-4 w-4" aria-hidden />} showLabel={false}>
        <div className="min-[1025px]:hidden">
          <CommandMenuItems ids={[...CLIPBOARD_BUTTONS, ...SHARE_MENU, "delete"]} />
          <DropdownMenuSeparator />
        </div>
        <CommandMenuItems ids={MORE_MENU} />
        <ZipCommand />
      </Menu>
      <button
        type="button"
        className="od-toolbar-btn od-focus ml-auto"
        aria-pressed={detailsOpen}
        aria-label="Details pane"
        title="Details pane (Alt+Shift+P)"
        onClick={() => toggleDetails()}
      >
        <PanelRight className="h-4 w-4" aria-hidden />
        <span className="hidden md:inline">Details</span>
      </button>
    </div>
  )
}

