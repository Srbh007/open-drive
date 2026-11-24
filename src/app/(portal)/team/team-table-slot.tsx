"use client"
// Purpose: /team's member table as a client-only chunk (it fetches nothing the server has not already sent, but its
// tabs, dialogs and selects are the heavy part of the page). `ssr: false` must live in a client file in Next 15.
import dynamic from "next/dynamic"
import { Skeleton } from "@/components/ui/skeleton"
import { MSG } from "@/lib/messages"

// Same height as TeamTable's own loading state (min-h-80), so the placeholder and the loading box line up.
export const TeamTableSlot = dynamic(() => import("@/components/admin/TeamTable").then((m) => m.TeamTable), {
  ssr: false,
  loading: () => (
    <Skeleton className="min-h-80 w-full" aria-busy="true">
      <span className="sr-only">{MSG.loading}</span>
    </Skeleton>
  ),
})
