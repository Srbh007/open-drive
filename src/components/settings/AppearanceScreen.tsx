"use client"
// Purpose: Settings → Appearance — everyone picks Light/Dark/System; owner/admins set the platform colours, font
// and corners with a live preview (prd F26). The server validates and checks contrast before saving.
import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useTheme } from "next-themes"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { FolderIcon } from "@/components/explorer/icons/FileTypeIcon"
import { isAdminRole, useMe } from "@/components/explorer/use-explorer-data"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { cn } from "@/lib/utils"
import { onColor } from "@/lib/color"

type Editor = { appearance: Appearance; defaults: Appearance; textColors: { light: string; dark: string } }

type Palette = { primary: string; background: string; surface: string }
export type Appearance = { light: Palette; dark: Palette; font: FontKey; radius: number }
type FontKey = "segoe" | "inter" | "system" | "serif" | "mono"

const FONTS: { key: FontKey; label: string; stack: string }[] = [
  { key: "segoe", label: "Windows (Segoe UI)", stack: '"Segoe UI Variable", "Segoe UI", system-ui, sans-serif' },
  { key: "inter", label: "Inter", stack: "var(--font-inter, Inter), sans-serif" },
  { key: "system", label: "Device default", stack: "system-ui, sans-serif" },
  { key: "serif", label: "Serif (Georgia)", stack: "Georgia, serif" },
  { key: "mono", label: "Monospace", stack: '"Cascadia Mono", ui-monospace, monospace' },
]
const MODES = [{ id: "system", label: "System" }, { id: "light", label: "Light" }, { id: "dark", label: "Dark" }]
const FIELDS: { key: keyof Palette; label: string }[] = [
  { key: "primary", label: "Primary (buttons, links, selection)" },
  { key: "background", label: "Background" },
  { key: "surface", label: "Panels" },
]

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = React.useId()
  return (
    <div className="flex items-center gap-2">
      <input id={id} type="color" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} className="h-9 w-12 cursor-pointer rounded-sm border border-border bg-transparent" />
      <Input aria-label={`${label} hex`} value={value} maxLength={7} onChange={(e) => onChange(e.target.value)} className="w-28 font-mono" />
      <label htmlFor={id} className="text-sm">{label}</label>
    </div>
  )
}

/** A mini explorer rendered with the draft values, so the effect is visible before saving. */
function Preview({ a, mode, text }: { a: Appearance; mode: "light" | "dark"; text: string }) {
  const p = a[mode]
  const font = FONTS.find((f) => f.key === a.font)?.stack
  const style: React.CSSProperties = { background: p.background, fontFamily: font, borderRadius: a.radius + 2, color: text }
  return (
    <div className="border border-border p-3" style={style} aria-label={`${mode} preview`}>
      <div className="mb-2 text-xs opacity-70">{mode === "light" ? "Light" : "Dark"}</div>
      <div className="flex items-center gap-3 p-2" style={{ background: p.surface, borderRadius: a.radius }}>
        <FolderIcon className="h-8 w-8" />
        <div className="flex-1 text-sm">Social Content<div className="text-xs opacity-70">File folder</div></div>
        <span className="px-3 py-1 text-sm font-medium" style={{ background: p.primary, color: onColor(p.primary), borderRadius: a.radius }}>Share</span>
      </div>
    </div>
  )
}

export function AppearanceScreen() {
  const qc = useQueryClient()
  const { theme, setTheme } = useTheme()
  const { data: me } = useMe()
  const admin = isAdminRole(me?.role)
  const saved = useQuery({ queryKey: ["appearance"], queryFn: () => api.get<Editor>(API.appearance), enabled: admin, staleTime: 60_000 })
  const [draft, setDraft] = React.useState<Appearance | null>(null)
  const [saving, setSaving] = React.useState(false)
  const value = draft ?? saved.data?.appearance

  const setColor = (mode: "light" | "dark", key: keyof Palette, v: string) => value && setDraft({ ...value, [mode]: { ...value[mode], [key]: v } })

  const save = async (next: Appearance) => {
    setSaving(true)
    try {
      const stored = await api.put<Appearance>(API.appearance, next)
      qc.setQueryData<Editor>(["appearance"], (old) => (old ? { ...old, appearance: stored } : old))
      setDraft(null)
      toast.success("Appearance saved", { description: "Everyone sees it on their next page load." })
      window.location.reload() // apply the server-rendered theme here right away
    } catch (err) {
      toast.error("Couldn't save the appearance", { description: errorMessage(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="mode-title">
        <h2 id="mode-title" className="mb-1 font-semibold">Your theme</h2>
        <p className="mb-3 text-sm text-muted-foreground">Only for you, on this browser.</p>
        <div role="radiogroup" aria-label="Theme" className="inline-flex rounded-md border border-border p-0.5">
          {MODES.map((m) => (
            <button key={m.id} type="button" role="radio" aria-checked={theme === m.id} onClick={() => setTheme(m.id)} className={cn("od-focus rounded-sm px-4 py-1.5 text-sm", theme === m.id ? "bg-selected font-medium" : "hover:bg-accent")}>
              {m.label}
            </button>
          ))}
        </div>
      </section>

      {admin && (
        <section aria-labelledby="brand-title" className="flex flex-col gap-4">
          <div>
            <h2 id="brand-title" className="font-semibold">Platform look (everyone)</h2>
            <p className="text-sm text-muted-foreground">Colours, font and corners for all members. Only the owner and admins can change this.</p>
          </div>
          {saved.isError ? (
            <p className="text-sm text-danger">Couldn&apos;t load the current look. {errorMessage(saved.error)}</p>
          ) : !value || !saved.data ? (
            <div className="h-40 animate-pulse rounded-md bg-muted" aria-busy="true" />
          ) : (
            <>
              <div className="grid gap-6 md:grid-cols-2">
                {(["light", "dark"] as const).map((mode) => (
                  <div key={mode} className="flex flex-col gap-2">
                    <h3 className="text-sm font-medium">{mode === "light" ? "Light theme" : "Dark theme"}</h3>
                    {FIELDS.map((f) => <ColorField key={f.key} label={f.label} value={value[mode][f.key]} onChange={(v) => setColor(mode, f.key, v)} />)}
                    <Preview a={value} mode={mode} text={saved.data.textColors[mode]} />
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-end gap-6">
                <label className="flex flex-col gap-1 text-sm">
                  Font
                  <select className="od-focus h-9 rounded-md border border-border bg-card px-2" value={value.font} onChange={(e) => setDraft({ ...value, font: e.target.value as FontKey /* options come from FONTS */ })}>
                    {FONTS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  Corner roundness: {value.radius}px
                  <input type="range" min={0} max={16} value={value.radius} onChange={(e) => setDraft({ ...value, radius: Number(e.target.value) })} className="w-48" />
                </label>
              </div>
              <div className="flex gap-2">
                <Button onClick={() => void save(value)} disabled={saving || !draft}>{saving ? "Saving…" : "Save for everyone"}</Button>
                <Button variant="outline" onClick={() => setDraft(null)} disabled={!draft || saving}>Discard changes</Button>
                <Button variant="ghost" onClick={() => void save(saved.data.defaults)} disabled={saving}>Reset to default</Button>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  )
}
