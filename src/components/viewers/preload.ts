// Purpose: download a viewer's code before the user opens a file of that kind (prd F27). The imports point at the
// same modules ViewerModal loads with next/dynamic, so they share one chunk and the click finds it ready.
import type { ViewerKind } from "@/lib/viewers"
import { whenIdle } from "@/lib/idle"

const LOADERS: Partial<Record<ViewerKind, () => Promise<unknown>>> = {
  pdf: () => import("./PdfViewer"),
  docx: () => import("./DocxViewer"),
  sheet: () => import("./SheetViewer"),
  code: () => import("./CodeViewer"),
  video: () => import("./VideoPlayer"),
}

const started = new Set<string>()

function once(key: string, load: () => Promise<unknown>): void {
  if (started.has(key)) return
  started.add(key)
  load().catch(() => started.delete(key)) // offline: try again next time
}

/** Loads the viewer frame and the viewers for the given kinds when the browser is idle. */
export function preloadViewers(kinds: Iterable<ViewerKind>): void {
  if (typeof window === "undefined") return
  const wanted = [...new Set(kinds)].filter((k) => LOADERS[k])
  const run = () => {
    once("modal", () => import("./ViewerModal"))
    for (const k of wanted) once(k, LOADERS[k] as () => Promise<unknown>)
  }
  whenIdle(run, 3000)
}
