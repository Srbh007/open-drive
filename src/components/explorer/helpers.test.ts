import { describe, expect, it, vi } from "vitest"
import { fileKind, typeLabel } from "./icons/file-kind"
import { locationHref, parseLocation } from "./location"
import { resolvePath } from "./PathEditor"
import { statusText } from "./StatusBar"
import { planFolderUpload } from "./upload-folder"
import { uniqueName } from "./use-explorer-commands"
import { storageLevel } from "./NavTree"
import { columnCount, effectiveLayout, VIEW_LAYOUT } from "./views/layout"

const D = "11111111-1111-4111-8111-111111111111"
const F = "22222222-2222-4222-8222-222222222222"

describe("file kinds and type lines", () => {
  it("labels like Windows", () => {
    expect(typeLabel("application/zip", "egpt.zip")).toBe("ZIP archive")
    expect(typeLabel("video/mp4", "P-0142_ig_1.mp4")).toBe("MP4 video")
    expect(typeLabel("image/jpeg", "a.jpg")).toBe("JPG image")
    expect(typeLabel("application/vnd.google-apps.folder", "x", true)).toBe("File folder")
    expect(typeLabel("application/octet-stream", "design.psd")).toBe("PSD File")
    expect(typeLabel("application/pdf", "r.pdf")).toBe("PDF document")
  })
  it("maps kinds from MIME and extension", () => {
    expect(fileKind("application/octet-stream", "a.7z")).toBe("archive")
    expect(fileKind("application/octet-stream", "main.py")).toBe("code")
    expect(fileKind("application/vnd.google-apps.spreadsheet")).toBe("gsheet")
    expect(fileKind("whatever", "x", true)).toBe("folder")
    expect(fileKind("application/x-unknown", "noext")).toBe("generic")
  })
})

describe("locations", () => {
  it("round-trips drive, folder and query", () => {
    expect(parseLocation(`/drive/${D}/${F}`, "?q=ready")).toEqual({ driveId: D, folderId: F, query: "ready" })
    expect(parseLocation("/drive", "")).toEqual({ driveId: null, folderId: null, query: "" })
    expect(parseLocation("/drive/not-a-uuid", "")).toEqual({ driveId: null, folderId: null, query: "" })
    expect(locationHref({ driveId: D, folderId: F, query: "a b" })).toBe(`/drive/${D}/${F}?q=a%20b`)
    expect(locationHref({ driveId: null, folderId: F })).toBe("/drive")
  })
})

describe("status bar", () => {
  it("reads like Windows", () => {
    expect(statusText(58, [])).toEqual(["58 items"])
    expect(statusText(1, [])).toEqual(["1 item"])
    expect(statusText(58, [{ size: 441 * 1024, isFolder: false }])).toEqual(["58 items", "1 item selected", "441 KB"])
    expect(statusText(3, [{ size: 0, isFolder: true }, { size: 0, isFolder: true }])).toEqual(["3 items", "2 items selected"])
  })
})

describe("storage thresholds", () => {
  it("warns at 80 % and is danger at 95 %", () => {
    expect(storageLevel(79, 100).tone).toBe("normal")
    expect(storageLevel(80, 100).tone).toBe("warning")
    expect(storageLevel(95, 100).tone).toBe("danger")
    expect(storageLevel(5, null)).toEqual({ pct: 0, tone: "normal" })
  })
})

describe("layout", () => {
  it("fits 5 tiles at 1920 px with the nav pane, collapses to one column on phones", () => {
    expect(columnCount(VIEW_LAYOUT.tiles, 1920 - 248 - 16)).toBe(5)
    expect(columnCount(effectiveLayout("tiles", { narrow: true, coarse: false }), 359)).toBe(1)
    expect(effectiveLayout("details", { narrow: false, coarse: true }).cellH).toBe(44)
  })
})

describe("names and paths", () => {
  it("picks the next free New folder name", () => {
    expect(uniqueName("New folder", new Set())).toBe("New folder")
    expect(uniqueName("New folder", new Set(["new folder", "new folder (2)"]))).toBe("New folder (3)")
  })

  it("plans folder uploads parents first", () => {
    const plan = planFolderUpload(["Top/a.txt", "Top/sub/b.txt", "Top/sub/deep/c.txt"])
    expect(plan.folders).toEqual(["Top", "Top/sub", "Top/sub/deep"])
    expect(plan.fileDirs).toEqual(["Top", "Top/sub", "Top/sub/deep"])
  })

  it("resolves typed paths segment by segment", async () => {
    const list = vi.fn(async (_drive: string, parent: string | null) => (parent === null ? [{ id: F, name: "Social Content" }] : [{ id: "33333333-3333-4333-8333-333333333333", name: "Ready" }]))
    const drives = [{ id: D, label: "Marketing" }]
    expect(await resolvePath("This PC\\Marketing\\social content\\READY", drives, list)).toBe(`/drive/${D}/33333333-3333-4333-8333-333333333333`)
    expect(await resolvePath("This PC", drives, list)).toBe("/drive")
    expect(await resolvePath("Nope", drives, list)).toBeNull()
    expect(await resolvePath("Marketing/Missing", drives, list)).toBeNull()
  })
})
