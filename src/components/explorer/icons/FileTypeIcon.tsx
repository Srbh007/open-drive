// Purpose: Open Drive's own file-type artwork (folder, disk, documents) drawn as SVG in token colours.
import * as React from "react"
import { cn } from "@/lib/utils"
import type { FileKind } from "./file-kind"

type IconProps = { size?: number; className?: string }

export function FolderIcon({ size = 48, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden className={cn("shrink-0", className)}>
      <path className="fill-folder-tab" d="M4 10a3 3 0 0 1 3-3h11l4 4h19a3 3 0 0 1 3 3v4H4z" />
      <path className="fill-folder" d="M4 16a3 3 0 0 1 3-3h34a3 3 0 0 1 3 3v22a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z" />
    </svg>
  )
}

export function DiskIcon({ size = 20, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className={cn("shrink-0", className)}>
      <rect className="fill-disk" x="2" y="7" width="20" height="10" rx="2" />
      <rect className="fill-icon-paper" x="4" y="13" width="9" height="2" rx="1" />
      <circle className="fill-success" cx="18.5" cy="14" r="1.2" />
    </svg>
  )
}

const BADGE: Partial<Record<FileKind, { fill: string; label: string }>> = {
  pdf: { fill: "fill-icon-pdf", label: "PDF" },
  word: { fill: "fill-icon-word", label: "W" },
  gdoc: { fill: "fill-icon-word", label: "DOC" },
  excel: { fill: "fill-icon-excel", label: "X" },
  gsheet: { fill: "fill-icon-excel", label: "SHT" },
  powerpoint: { fill: "fill-icon-powerpoint", label: "P" },
  gslide: { fill: "fill-icon-powerpoint", label: "SLD" },
  archive: { fill: "fill-icon-archive", label: "ZIP" },
  code: { fill: "fill-icon-code", label: "</>" },
  text: { fill: "fill-icon-text", label: "TXT" },
}

function Glyph({ kind }: { kind: FileKind }) {
  if (kind === "image") {
    return (
      <g>
        <rect className="fill-icon-image" x="12" y="18" width="24" height="18" rx="2" />
        <path className="fill-icon-paper" d="M14 34l7-8 5 5 3-3 5 6z" />
        <circle className="fill-icon-paper" cx="30" cy="23" r="2.2" />
      </g>
    )
  }
  if (kind === "video") {
    return (
      <g>
        <rect className="fill-icon-video" x="12" y="18" width="24" height="18" rx="2" />
        <path className="fill-icon-paper" d="M21 22.5v9l8-4.5z" />
      </g>
    )
  }
  if (kind === "audio") {
    return <path className="fill-icon-audio" d="M28 16v13.2a4 4 0 1 1-2-3.4V20l-7 1.6v9.6a4 4 0 1 1-2-3.4V19.2z" />
  }
  const badge = BADGE[kind]
  if (!badge) return <path className="fill-icon-paper-edge" d="M14 22h20v2H14zm0 5h20v2H14zm0 5h14v2H14z" />
  return (
    <g>
      <rect className={badge.fill} x="8" y="24" width="26" height="14" rx="2" />
      <text x="21" y="34.5" textAnchor="middle" fontSize={badge.label.length > 2 ? 7.5 : 10} fontWeight="700" className="fill-icon-paper font-sans">
        {badge.label}
      </text>
    </g>
  )
}

/** One icon per kind (design.md §3 FileTypeIcon); folders use the yellow folder artwork. */
export const FileTypeIcon = React.memo(function FileTypeIcon({ kind, size = 48, className }: IconProps & { kind: FileKind }) {
  if (kind === "folder") return <FolderIcon size={size} className={className} />
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden className={cn("shrink-0", className)}>
      <path className="fill-icon-paper stroke-icon-paper-edge" strokeWidth="1.2" d="M10 4h20l10 10v28a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" />
      <path className="fill-icon-paper-edge" d="M30 4v8a2 2 0 0 0 2 2h8z" />
      <Glyph kind={kind} />
    </svg>
  )
})
