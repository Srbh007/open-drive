"use client"
// Purpose: shares the open location, its items and the command runner between the explorer panes of one page.
import * as React from "react"
import type { DriveSummary, FileItem } from "@/lib/types"
import type { CommandId, CommandState } from "./commands"
import type { ExplorerLocation } from "./location"

export type ExplorerContextValue = {
  location: ExplorerLocation
  items: readonly FileItem[]
  drives: readonly DriveSummary[]
  total: number
  states: Record<CommandId, CommandState>
  selected: readonly FileItem[]
  run: (id: CommandId, target?: FileItem) => void
  rename: (file: FileItem, name: string) => Promise<void>
}

const ExplorerContext = React.createContext<ExplorerContextValue | null>(null)

export const ExplorerProvider = ExplorerContext.Provider

export function useExplorer(): ExplorerContextValue {
  const value = React.useContext(ExplorerContext)
  if (!value) throw new Error("useExplorer must be used inside ExplorerProvider")
  return value
}
