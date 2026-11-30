"use client"
// Purpose: right-click menus in Windows order — one for items (the selection), one for empty space (View, Sort, New…).
import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { RotateCw } from "lucide-react"
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu"
import {
  DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu"
import type { SortKey } from "@/lib/types"
import { useExplorerStore, VIEW_MODES } from "./store"
import { COMMAND_ITEMS, NEW_MENU, SHARE_MENU } from "./command-items"
import type { CommandId } from "./commands"
import { useExplorer } from "./explorer-context"
import { VIEW_LABELS } from "./views/layout"
import { selectedFolderZip, ZipMenuItem } from "@/components/custom-folders/ZipMenuItem"

const ITEM_MENU: (CommandId | "share" | "-")[] = ["open", "preview", "download", "-", "cut", "copy", "rename", "share", "delete", "-", "editInGoogle", "socialSetup", "-", "properties"]
const SORT_LABELS: Record<SortKey, string> = { name: "Name", modifiedAt: "Date modified", type: "Type", size: "Size" }
const HIDE_WHEN_OFF: ReadonlySet<CommandId> = new Set(["socialSetup", "editInGoogle", "preview"])
const SUB_CLASS = "w-56 shadow-menu"

function Entry({ id }: { id: CommandId }) {
  const { states, run } = useExplorer()
  const item = COMMAND_ITEMS[id]
  const state = states[id]
  if (!state.enabled && HIDE_WHEN_OFF.has(id)) return null
  const Icon = item.icon
  return (
    <DropdownMenuItem disabled={!state.enabled} title={state.reason} onClick={() => run(id)}>
      <Icon aria-hidden /> <span className="flex-1">{state.label ?? item.label}</span>
      {item.shortcut && <DropdownMenuShortcut>{item.shortcut}</DropdownMenuShortcut>}
    </DropdownMenuItem>
  )
}

function Sub({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>{label}</DropdownMenuSubTrigger>
      <DropdownMenuSubContent className={SUB_CLASS}>{children}</DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

function ItemMenu() {
  // "Download as ZIP" sits after Download and shows only for one selected folder (OD-137 D7).
  const zip = selectedFolderZip(useExplorer().selected)
  return ITEM_MENU.map((entry, i) => {
    if (entry === "-") return <DropdownMenuSeparator key={i} />
    if (entry === "share") return <Sub key={i} label="Share">{SHARE_MENU.map((id) => <Entry key={id} id={id} />)}</Sub>
    if (entry === "download" && zip) return <React.Fragment key={entry}><Entry id={entry} /><ZipMenuItem target={zip} /></React.Fragment>
    return <Entry key={entry} id={entry} />
  })
}

function EmptySpaceMenu() {
  const qc = useQueryClient()
  const setView = useExplorerStore((s) => s.setView)
  const setSort = useExplorerStore((s) => s.setSort)
  return (
    <>
      <Sub label="View">{VIEW_MODES.map((m) => <DropdownMenuItem key={m} onClick={() => setView(m)}>{VIEW_LABELS[m]}</DropdownMenuItem>)}</Sub>
      <Sub label="Sort by">
        {(Object.keys(SORT_LABELS) as SortKey[] /* SORT_LABELS is keyed by SortKey */).map((k) => <DropdownMenuItem key={k} onClick={() => setSort(k)}>{SORT_LABELS[k]}</DropdownMenuItem>)}
      </Sub>
      <DropdownMenuItem onClick={() => void qc.invalidateQueries()}>
        <RotateCw aria-hidden /> Refresh
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <Entry id="paste" />
      <DropdownMenuSeparator />
      <Sub label="New">{NEW_MENU.map((id) => <Entry key={id} id={id} />)}</Sub>
      <DropdownMenuSeparator />
      <Entry id="selectAll" />
    </>
  )
}

/** Wraps the items area; `onTarget` from the items grid tells which menu to show before it opens. */
export function ItemContextMenu({ children }: { children: (onTarget: (isItem: boolean) => void) => React.ReactNode }) {
  const [isItem, setIsItem] = React.useState(false)
  return (
    <ContextMenu>
      <ContextMenuTrigger className="flex min-h-0 min-w-0 flex-1 flex-col">{children(setIsItem)}</ContextMenuTrigger>
      <ContextMenuContent className="w-60">{isItem ? <ItemMenu /> : <EmptySpaceMenu />}</ContextMenuContent>
    </ContextMenu>
  )
}
