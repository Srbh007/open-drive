"use client"
// Purpose: the login page wipes saved folder lists, so the next person on this browser never sees the last one's.
import * as React from "react"
import { clearPersistedQueryCache } from "@/lib/query-persist"

export function ClearSavedData() {
  React.useEffect(() => clearPersistedQueryCache(), [])
  return null
}
