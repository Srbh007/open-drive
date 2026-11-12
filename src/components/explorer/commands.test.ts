import { describe, expect, it } from "vitest"
import type { FileItem } from "@/lib/types"
import { commandStates, type CommandContext } from "./commands"

function file(id: string, over: Partial<FileItem> = {}): FileItem {
  return { id, driveAccountId: "d1", name: `${id}.txt`, title: null, mimeType: "text/plain", isFolder: false, size: 10, hasThumbnail: false, width: null, height: null, durationMs: null, modifiedAt: null, parentId: null, ...over }
}

const base: CommandContext = { inFolder: true, isSearch: false, selected: [], itemCount: 3, canEdit: true, isAdmin: false, clipboard: null }

describe("commandStates", () => {
  it("nothing selected: only New, Select all and Invert apply", () => {
    const s = commandStates(base)
    expect(s.newFolder.enabled).toBe(true)
    expect(s.uploadFiles.enabled).toBe(true)
    expect(s.selectAll.enabled).toBe(true)
    for (const id of ["cut", "copy", "rename", "delete", "shareEdit", "download", "properties", "paste"] as const) expect(s[id].enabled).toBe(false)
  })

  it("one file selected enables the single-item commands", () => {
    const s = commandStates({ ...base, selected: [file("a")] })
    for (const id of ["cut", "copy", "rename", "delete", "shareEdit", "shareView", "shareRaw", "download", "properties", "open", "preview"] as const) expect(s[id].enabled).toBe(true)
    expect(s.shareImage.enabled).toBe(false)
    expect(s.editInGoogle.enabled).toBe(false)
  })

  it("image and Google files get their extra commands; folders cannot get a raw link or download", () => {
    expect(commandStates({ ...base, selected: [file("i", { mimeType: "image/png" })] }).shareImage.enabled).toBe(true)
    expect(commandStates({ ...base, selected: [file("g", { mimeType: "application/vnd.google-apps.document" })] }).editInGoogle.enabled).toBe(true)
    const folder = commandStates({ ...base, selected: [file("f", { isFolder: true })] })
    expect(folder.shareRaw.enabled).toBe(false)
    expect(folder.download.enabled).toBe(false)
    expect(folder.socialSetup.enabled).toBe(false)
    expect(commandStates({ ...base, isAdmin: true, selected: [file("f", { isFolder: true })] }).socialSetup.enabled).toBe(true)
  })

  it("several items: rename is off; share becomes bulk; cut/delete stay on", () => {
    const s = commandStates({ ...base, selected: [file("a"), file("b")] })
    expect(s.rename.enabled).toBe(false)
    expect(s.shareEdit).toMatchObject({ enabled: true, label: "Copy edit links for 2 files" })
    expect(s.cut.enabled).toBe(true)
    expect(s.delete.enabled).toBe(true)
    expect(s.download.enabled).toBe(true)
  })

  it("paste needs a clipboard and an open folder (not search results)", () => {
    const clipboard = { mode: "cut" as const, ids: ["a"], driveId: "d1" }
    expect(commandStates({ ...base, clipboard }).paste.enabled).toBe(true)
    expect(commandStates({ ...base, clipboard, isSearch: true }).paste.enabled).toBe(false)
    expect(commandStates({ ...base, clipboard, inFolder: false }).paste.enabled).toBe(false)
  })

  it("viewers see edit commands disabled with the reason; read-only commands still work", () => {
    const clipboard = { mode: "cut" as const, ids: ["a"], driveId: "d1" }
    const s = commandStates({ ...base, canEdit: false, clipboard, selected: [file("a")] })
    for (const id of ["cut", "paste", "rename", "delete", "newFolder", "uploadFiles", "shareEdit", "shareRaw"] as const) {
      expect(s[id]).toEqual({ enabled: false, reason: "You can't edit this Drive" })
    }
    expect(s.copy.enabled).toBe(true)
    expect(s.download.enabled).toBe(true)
    expect(s.properties.enabled).toBe(true)
  })
})
