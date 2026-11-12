// Purpose: bulk share labels and the spreadsheet clipboard format (prd F25).
import { describe, expect, it } from "vitest"
import { commandStates } from "./commands"
import { linksAsSheetRows } from "./use-explorer-commands"
import type { FileItem } from "@/lib/types"

const file = (id: string, mimeType = "image/jpeg"): FileItem => ({ id, driveAccountId: "d", name: `${id}.jpg`, title: null, mimeType, isFolder: false, size: 1, hasThumbnail: false, width: null, height: null, durationMs: null, modifiedAt: null, parentId: null })
const ctx = (selected: FileItem[], canEdit = true) => ({ inFolder: true, isSearch: false, selected, itemCount: 10, canEdit, isAdmin: false, clipboard: null })

describe("bulk share", () => {
  it("labels share commands with the selection count", () => {
    const states = commandStates(ctx([file("a"), file("b"), file("c")]))
    expect(states.shareEdit).toMatchObject({ enabled: true, label: "Copy edit links for 3 files" })
    expect(states.shareRaw.label).toBe("Copy raw links for 3 files")
    expect(commandStates(ctx([file("a")])).shareEdit.label).toBeUndefined()
    expect(commandStates(ctx([file("a"), file("b")], false)).shareEdit).toMatchObject({ enabled: false })
  })

  it("copies tab-separated name and link rows for spreadsheets", () => {
    expect(linksAsSheetRows([{ fileId: "1", name: "SKU 1\twide.jpg", url: "https://x/r/a/SKU.jpg" }, { fileId: "2", name: "b.png", url: "https://x/r/b/b.png" }]))
      .toBe("SKU 1 wide.jpg\thttps://x/r/a/SKU.jpg\nb.png\thttps://x/r/b/b.png")
  })
})
