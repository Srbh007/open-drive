"use client"
// Purpose: the upload rows, virtualised so thousands of files (a whole project) stay smooth while progress updates.
import * as React from "react"
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual"
import type { UploadState } from "@/lib/use-resumable-upload"
import { UploadRow } from "./UploadRow"

const ROW_ESTIMATE_PX = 81

type Props = {
  uploads: UploadState[]
  onUpdateTitle: (id: string, title: string) => void
  onRetry: (id: string) => void
  onCancel: (id: string) => void
}

export function UploadList({ uploads, onUpdateTitle, onRetry, onCancel }: Props) {
  const scrollRef = React.useRef<HTMLDivElement>(null)
  // The row holding focus stays rendered, so a half-typed title isn't lost when it scrolls out of view.
  const focusedIndex = React.useRef<number | null>(null)
  const rangeExtractor = React.useCallback((range: Range) => {
    const indexes = defaultRangeExtractor(range)
    const pinned = focusedIndex.current
    if (pinned === null || pinned >= range.count || indexes.includes(pinned)) return indexes
    return [...indexes, pinned].sort((a, b) => a - b)
  }, [])
  const virtualizer = useVirtualizer({
    count: uploads.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_ESTIMATE_PX,
    getItemKey: (index) => uploads[index]?.id ?? index,
    overscan: 6,
    rangeExtractor,
  })

  return (
    <div
      ref={scrollRef}
      className="od-scroll max-h-[70vh] overflow-y-auto"
      onFocus={(e) => {
        const row = (e.target as HTMLElement).closest<HTMLElement>("[data-index]") // focus events only come from elements
        focusedIndex.current = row ? Number(row.dataset.index) : null
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) focusedIndex.current = null
      }}
    >
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((row) => {
          const upload = uploads[row.index]
          if (!upload) return null
          return (
            <div
              key={row.key}
              data-index={row.index}
              ref={virtualizer.measureElement}
              className="absolute left-0 top-0 w-full border-b border-border"
              style={{ transform: `translateY(${row.start}px)` }}
            >
              <UploadRow upload={upload} onUpdateTitle={onUpdateTitle} onRetry={onRetry} onCancel={onCancel} />
            </div>
          )
        })}
      </div>
    </div>
  )
}
