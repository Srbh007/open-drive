// Purpose: OD-138 S3/S4 — the upload queue outlives page changes, the tab-close warning follows activity, the dock
// hides on /upload, and a refused first chunk fails fast with a clear message.
import * as React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MSG } from "@/lib/messages"
import { API } from "@/lib/api-routes"
import { UploadDock } from "./UploadDock"
import { UploadsProvider, useUploads } from "./UploadsProvider"

let pathname = "/files"
vi.mock("next/navigation", () => ({ usePathname: () => pathname }))
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }))

const SESSION = "https://google.test/upload-session"
const envelope = (data: unknown) => new Response(JSON.stringify({ success: true, data, error: null, meta: null }), { status: 200 })

type GoogleMode = "hang" | "refuse"
let googleMode: GoogleMode = "hang"
const googleCalls: string[] = []

beforeEach(() => {
  pathname = "/files"
  googleMode = "hang"
  googleCalls.length = 0
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === API.uploadDirect) return Promise.resolve(envelope({ sessionUrl: SESSION }))
      if (url.startsWith(SESSION)) {
        googleCalls.push(url)
        if (googleMode === "refuse") return Promise.reject(new TypeError("Failed to fetch"))
        return new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))))
      }
      return Promise.resolve(envelope({}))
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const file = () => new File(["hello world"], "clip.mp4", { type: "video/mp4" })

function Consumer({ label = "consumer" }: { label?: string }) {
  const { uploads, addUploadsTo, cancelAll, activeCount } = useUploads()
  return (
    <div data-testid={label}>
      <span data-testid="count">{uploads.length}</span>
      <span data-testid="active">{activeCount}</span>
      <span data-testid="status">{uploads.map((u) => `${u.status}:${u.error ?? ""}`).join("|")}</span>
      <button onClick={() => addUploadsTo("drive-1", [file()])}>add</button>
      <button onClick={cancelAll}>cancel</button>
    </div>
  )
}

function Harness({ showConsumer, children }: { showConsumer: boolean; children?: React.ReactNode }) {
  const [qc] = React.useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }))
  return (
    <QueryClientProvider client={qc}>
      <UploadsProvider>
        {showConsumer && <Consumer />}
        {children}
      </UploadsProvider>
    </QueryClientProvider>
  )
}

describe("UploadsProvider", () => {
  it("keeps the queue when the consumer unmounts and remounts (page navigation)", async () => {
    const view = render(<Harness showConsumer />)
    fireEvent.click(screen.getByText("add"))
    await waitFor(() => expect(screen.getByTestId("count").textContent).toBe("1"))
    view.rerender(<Harness showConsumer={false} />)
    expect(screen.queryByTestId("consumer")).toBeNull()
    view.rerender(<Harness showConsumer />)
    expect(screen.getByTestId("count").textContent).toBe("1")
    expect(screen.getByTestId("active").textContent).toBe("1")
  })

  it("throws a clear error outside the provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    expect(() => render(<Consumer />)).toThrow(/UploadsProvider/)
  })

  it("registers beforeunload only while uploads are active", async () => {
    const add = vi.spyOn(window, "addEventListener")
    const remove = vi.spyOn(window, "removeEventListener")
    const registered = () => add.mock.calls.filter(([type]) => type === "beforeunload").length
    const removed = () => remove.mock.calls.filter(([type]) => type === "beforeunload").length
    render(<Harness showConsumer />)
    expect(registered()).toBe(0)

    fireEvent.click(screen.getByText("add"))
    await waitFor(() => expect(registered()).toBe(1))
    const event = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)

    fireEvent.click(screen.getByText("cancel"))
    await waitFor(() => expect(removed()).toBe(1))
    const after = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(after)
    expect(after.defaultPrevented).toBe(false)
  })

  it("fails fast with the Google-refused message after 3 quick retries of the first chunk", async () => {
    googleMode = "refuse"
    render(<Harness showConsumer />)
    fireEvent.click(screen.getByText("add"))
    await waitFor(() => expect(screen.getByTestId("status").textContent).toBe(`error:${MSG.uploadGoogleRefused}`), { timeout: 5000 })
    expect(googleCalls).toHaveLength(4) // first try + 3 quick retries, not 5 attempts with backoff
  })
})

describe("offline uploads", () => {
  const setOnline = (value: boolean) => Object.defineProperty(window.navigator, "onLine", { value, configurable: true })
  afterEach(() => setOnline(true))

  it("waits with the offline message instead of retrying, then continues on the 'online' event", async () => {
    googleMode = "refuse"
    setOnline(false)
    render(<Harness showConsumer />)
    fireEvent.click(screen.getByText("add"))
    await waitFor(() => expect(screen.getByTestId("status").textContent).toBe(`error:${MSG.uploadOffline}`), { timeout: 5000 })
    expect(googleCalls).toHaveLength(1) // no retry burst while offline

    setOnline(true)
    googleMode = "hang"
    await act(async () => {
      window.dispatchEvent(new Event("online"))
    })
    await waitFor(() => expect(googleCalls.length).toBeGreaterThan(1))
    await waitFor(() => expect(screen.getByTestId("status").textContent).not.toContain(MSG.uploadOffline))
  })

  it("does not auto-retry a file that failed for another reason when the connection returns", async () => {
    googleMode = "refuse"
    render(<Harness showConsumer />)
    fireEvent.click(screen.getByText("add"))
    await waitFor(() => expect(screen.getByTestId("status").textContent).toBe(`error:${MSG.uploadGoogleRefused}`), { timeout: 5000 })
    const calls = googleCalls.length
    await act(async () => {
      window.dispatchEvent(new Event("online"))
    })
    expect(googleCalls).toHaveLength(calls)
  })
})

describe("UploadDock", () => {
  const dock = () => (
    <Harness showConsumer>
      <UploadDock />
    </Harness>
  )

  it("is empty with no uploads", () => {
    render(dock())
    expect(screen.queryByRole("region")).toBeNull()
  })

  it("shows the title and progress on other pages and is hidden on /upload", async () => {
    const view = render(dock())
    fireEvent.click(screen.getByText("add"))
    const title = MSG.uploadDockTitle(1)
    await waitFor(() => expect(screen.getByRole("region", { name: title })).toBeTruthy())
    expect(screen.getByRole("progressbar", { name: MSG.uploadOverall(0) })).toBeTruthy()
    expect(screen.getByText(MSG.uploadPageTitle).getAttribute("href")).toBe("/upload")

    pathname = "/upload"
    view.rerender(dock())
    expect(screen.queryByRole("region")).toBeNull()
    expect(screen.getByTestId("count").textContent).toBe("1") // still queued, only the dock is hidden
  })

  it("collapses and expands, and cancels everything", async () => {
    render(dock())
    fireEvent.click(screen.getByText("add"))
    await waitFor(() => screen.getByRole("region"))
    fireEvent.click(screen.getByRole("button", { name: MSG.uploadDockHide }))
    expect(screen.queryByRole("progressbar")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: MSG.uploadDockShow }))
    expect(screen.getByRole("progressbar")).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: new RegExp(MSG.uploadCancelAll) }))
    })
    await waitFor(() => expect(screen.getByTestId("active").textContent).toBe("0"))
  })
})
