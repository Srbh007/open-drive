"use client"
// Purpose: "Search <folder>" box — 300 ms debounce into the ?q= of the current Drive (or every Drive from other pages).
import * as React from "react"
import { useRouter } from "next/navigation"
import { Search, X } from "lucide-react"
import { MSG } from "@/lib/messages"
import { locationHref } from "./location"
import type { Place } from "./use-place"

const DEBOUNCE_MS = 300
export const SEARCH_INPUT_ID = "od-search"

export function SearchBox({ place }: { place: Place }) {
  const router = useRouter()
  const [value, setValue] = React.useState(place.location.query)
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const { driveId, folderId } = place.location
  const placeName = place.location.query ? (place.crumbs.at(-1)?.label ?? MSG.thisPc) : place.name

  React.useEffect(() => setValue(place.location.query), [place.location.query])
  React.useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  const apply = React.useCallback(
    (q: string) => {
      const href = locationHref({ driveId, folderId, query: q.trim() })
      if (place.isExplorer) router.replace(href)
      else if (q.trim()) router.push(href)
    },
    [driveId, folderId, place.isExplorer, router],
  )

  const onChange = (q: string) => {
    setValue(q)
    if (timer.current) clearTimeout(timer.current)
    if (place.isExplorer) timer.current = setTimeout(() => apply(q), DEBOUNCE_MS)
  }

  return (
    <div className="relative ml-1 h-8 w-28 shrink-0 sm:w-40 lg:w-64">
      <input
        id={SEARCH_INPUT_ID}
        type="search"
        value={value}
        placeholder={MSG.searchIn(placeName)}
        aria-label={MSG.searchIn(placeName)}
        className="h-full w-full rounded-md border border-border bg-card pl-2 pr-8 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            if (timer.current) clearTimeout(timer.current)
            apply(value)
          }
          if (e.key === "Escape" && value) {
            e.stopPropagation()
            onChange("")
          }
        }}
      />
      {value ? (
        <button type="button" aria-label="Clear search" title="Clear search" className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-sm hover:bg-accent" onClick={() => onChange("")}>
          <X className="h-3.5 w-3.5" aria-hidden />
        </button>
      ) : (
        <Search className="pointer-events-none absolute right-2 top-2 h-4 w-4 text-muted-foreground" aria-hidden />
      )}
    </div>
  )
}
