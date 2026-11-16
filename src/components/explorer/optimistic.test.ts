import { describe, expect, it } from "vitest"
import { QueryClient } from "@tanstack/react-query"
import type { FileItem } from "@/lib/types"
import { isTempId, optimisticAddFolder, optimisticRename, placeholderFolder, restoreSnapshot, settleFolder } from "./optimistic"

const D = "d1"

function item(id: string, name: string, isFolder = false): FileItem {
  return { id, driveAccountId: D, name, title: null, mimeType: "text/plain", isFolder, size: 1, hasThumbnail: false, width: null, height: null, durationMs: null, modifiedAt: null, parentId: null }
}

const KEY = ["items", D, "root", "name", "asc", false]

function setup() {
  const qc = new QueryClient()
  const page = { data: [item("f1", "Alpha", true), item("f2", "Zed", true), item("a", "a.txt")], meta: { page: 1, limit: 100, total: 3 } }
  qc.setQueryData(KEY, { pages: [page], pageParams: [1] })
  const names = () => (qc.getQueryData(KEY) as { pages: { data: FileItem[] }[] }).pages[0].data.map((f) => f.name)
  return { qc, names }
}

describe("optimistic cache edits", () => {
  it("renames in the cache and rolls back from the snapshot", async () => {
    const { qc, names } = setup()
    const snap = await optimisticRename(qc, item("a", "a.txt"), "b.txt")
    expect(names()).toEqual(["Alpha", "Zed", "b.txt"])
    restoreSnapshot(qc, snap)
    expect(names()).toEqual(["Alpha", "Zed", "a.txt"])
  })

  it("inserts a placeholder folder in name order, then swaps or removes it", async () => {
    const { qc, names } = setup()
    const temp = placeholderFolder(D, null, "Middle")
    expect(isTempId(temp.id)).toBe(true)
    await optimisticAddFolder(qc, temp)
    expect(names()).toEqual(["Alpha", "Middle", "Zed", "a.txt"])
    settleFolder(qc, temp, item("real", "Middle", true))
    expect(names()).toEqual(["Alpha", "Middle", "Zed", "a.txt"])
    const again = placeholderFolder(D, null, "Beta")
    await optimisticAddFolder(qc, again)
    settleFolder(qc, again, null)
    expect(names()).toEqual(["Alpha", "Middle", "Zed", "a.txt"])
  })
})
