# Design · Open Drive · v2.0

Nov 9, 2026 · Owner: CTO + UI owner. Target: the Windows 11 File Explorer experience (owner's reference screenshot, dark mode), with our own artwork and icons.

## 1. Tokens (`src/styles/tokens.css`)

All colours exist in light and dark. Components use the Tailwind names in the last column, never raw values.

| Token | Light | Dark | Use | Tailwind |
|---|---|---|---|---|
| `--color-bg` | `#F3F3F3` | `#202020` | App canvas (Mica-like) | `bg-background` |
| `--color-surface` | `#FFFFFF` | `#272727` | Main pane, menus | `bg-card` |
| `--color-surface-2` | `#F9F9F9` | `#2C2C2C` | Address row, command bar, nav pane | `bg-muted` |
| `--color-hover` | `#0000000A` | `#FFFFFF0F` | Hover on items/buttons | `bg-accent` |
| `--color-selected` | `#0000000F` | `#FFFFFF15` | Selected item fill | `bg-selected` |
| `--color-selected-border` | `#00000024` | `#FFFFFF2E` | Selected item outline | `border-selected` |
| `--color-border` | `#E5E5E5` | `#3A3A3A` | Dividers, inputs | `border-border` |
| `--color-text` | `#1A1A1A` | `#FFFFFF` | Primary text | `text-foreground` |
| `--color-muted` | `#5D5D5D` | `#C5C5C5` | Type/size lines, status bar | `text-muted-foreground` |
| `--color-primary` | `#005FB8` | `#60CDFF` | Focus ring, links, progress, accent | `text-primary` |
| `--color-folder` | `#F8C74C` | `#F8C74C` | Folder icon body (own SVG) | `text-folder` |
| `--color-folder-tab` | `#E3A21A` | `#E3A21A` | Folder icon tab | `text-folder-tab` |
| `--color-success / warning / danger` | `#0F7B0F / #9D5D00 / #C42B1C` | `#6CCB5F / #FCE100 / #FF99A4` | Badges, storage thresholds (80 %, 95 %) | `text-success` … |
| `--drive-1 … --drive-8` | rotation | same | Drive identity dot | `bg-drive-N` |
| `--space-1 … --space-8` | 4 · 8 · 12 · 16 · 20 · 24 · 32 · 40 px | | Spacing | `p-1…` |
| `--font-sans` | "Segoe UI Variable", "Segoe UI", Inter, system-ui | | All UI | `font-sans` |
| `--font-mono` | "Cascadia Mono", "JetBrains Mono", monospace | | Code viewer | `font-mono` |
| `--text-xs … --text-2xl` | 12 · 13 · 14 · 16 · 20 · 28 px | | 14 body, 12 meta | `text-*` |
| `--radius-sm / -md / -lg` | 4 / 6 / 8 px | | Items 4, buttons 6, menus/dialogs 8 | `rounded-*` |
| `--shadow-menu` | `0 8px 16px #00000024` | `0 8px 16px #00000066` | Menus, flyouts | `shadow-menu` |
| `--color-on-primary / --color-on-danger` | `#FFFFFF / #FFFFFF` | `#000000 / #000000` | Text on primary / danger fills | `text-primary-foreground` · `text-destructive-foreground` |
| `--color-scrim / --color-on-scrim` | `#000000CC / #FFFFFF` | same | Viewer backdrop, drawer overlay, text on it | `bg-scrim` · `text-on-scrim` |
| `--color-icon-*` (image, video, audio, pdf, word, excel, powerpoint, archive, code, text, paper, paper-edge) · `--color-disk` | own artwork palette | paper/disk lighter in dark | File-type icons in `components/explorer/icons/` | `fill-icon-*` · `fill-disk` |

Drive rotation (`--drive-1 … --drive-8`): `#E74856 #F7630C #FFB900 #16C60C #00B7C3 #0078D4 #8764B8 #E3008C`. Text scale maps to Tailwind `text-xs` 12 · `text-sm` 13 · `text-base` 14 · `text-lg` 16 · `text-xl` 20 · `text-2xl` 28; spacing base `--spacing: 4px` so `p-1…p-10` = 4…40 px. Fonts: Inter is self-hosted via `next/font` as `--font-inter` and sits after Segoe UI in `--font-sans`.

## 2. Global helpers (`src/app/globals.css`)

`.od-toolbar-btn` (32 px high icon+label button) · `.od-item` (hover/selected/focus states for any explorer item) · `.od-focus` (2 px `--color-primary` outline, 1 px offset) · `.od-scroll` (thin scrollbars) · `.od-truncate-2` (two-line clamp for icon labels).

## 3. Components

### Explorer shell (`src/components/explorer`)

URLs: `/drive` = This PC, `/drive/<driveId>` = Drive root, `/drive/<driveId>/<folderId>` = a folder, `?q=` = search (current Drive, or every Drive from This PC). Home `/` (Drives + recent), Gallery `/gallery` (recent photos/videos), pinned Dashboard `/dashboard`, Upload, Links, Favorites; admins also Team and Settings (`/settings`, `/settings/api-keys`, `/settings/webhooks`).

```
┌────────────────────────────────────────────────────────────────────────┐
│ ← → ↑ ⟳ │ ⌂ > Marketing Drive > Social Content >      │ 🔍 Search Ready │  AddressBar 48px
├────────────────────────────────────────────────────────────────────────┤
│ ⊕ New ▾ │ ✂ ⧉ 📋 ✎ ⇪ 🗑 │ ⇅ Sort ▾  ☰ View ▾  … │            ▯ Details │  CommandBar 48px
├───────────────┬────────────────────────────────────────────┬───────────┤
│ ⌂ Home        │ [📁 Inbox]      [📁 Ready]     [📁 Published]│ Details   │
│ 🖼 Gallery     │ [🎬 P-0142_ig_1.mp4  MP4 video  82.8 MB]     │ pane      │
│ 📌 Dashboard   │ [🗜 egpt.zip  ZIP archive  441 KB] …          │ (toggle)  │
│ 📌 Upload      │                                              │           │
│ 📌 Links       │                                              │           │
│ 📌 Favorites   │                                              │           │
│ ─────────     │                                              │           │
│ ▾ 💻 This PC   │                                              │           │
│   ▸ 🖴 Marketing│                                             │           │
│     ▓▓▓░ 182 GB│                                             │           │
│ ▸ 🔗 Shared    │                                              │           │
│ ⚙ Settings    │                                              │           │
├───────────────┴────────────────────────────────────────────┴───────────┤
│ 58 items  |  1 item selected  441 KB                                    │  StatusBar 24px
└────────────────────────────────────────────────────────────────────────┘
```

| Component | Variants | States | Notes |
|---|---|---|---|
| AddressBar | breadcrumb / edit mode (Ctrl+L) | default, focused, loading | Each chevron opens the sibling-folder menu. Home icon at start. |
| SearchBox | – | empty, typing (300 ms debounce), results | Placeholder "Search <current folder>"; Enter searches the visible Drives |
| CommandBar | – | buttons disabled when not applicable | New ▾ · Cut · Copy · Paste · Rename · Share · Delete · Sort ▾ · View ▾ · … ▾ · Details toggle. Icon-only buttons have tooltip + aria-label. |
| NavPane | expanded / collapsed (≤ 1024 px: drawer) | loading skeleton, error row with Retry | Pinned items with pin glyph; "This PC" group lists Drives as disks with storage bar; lazy folder tree |
| DiskItem | normal / reconnect | – | Disk icon + label + `used of total` bar (warning ≥ 80 %, danger ≥ 95 %) |
| ItemsView | tiles · xl-icons · l-icons · m-icons · list · details · gallery | loading (skeleton of same layout), empty, error | Virtualised; 100 items per page; folders first |
| TileItem | folder / file / thumbnail | hover, selected, focused, cut (50 % opacity), renaming | 48 px icon, name (1 line), type, size; width 300 px |
| IconItem | xl 256 / l 96 / m 48 px | same | Name under icon, 2-line clamp |
| DetailsView | – | sortable headers with arrow | Name · Date modified · Type · Size · Drive |
| StatusBar | – | – | `N items` · `N items selected` · total size of selection |
| DetailsPane | – | none selected ("Select a file to see details"), loading, error | Thumbnail/preview, properties, actions |
| ContextMenu | item / empty space | – | Same commands as the command bar, Windows order |
| FileTypeIcon | per kind: folder, image, video, audio, pdf, word, excel, powerpoint, archive, code, text, google doc/sheet/slide, generic | – | Our own SVGs in `components/explorer/icons/` |

Other components keep their v1 behaviour: viewers, upload page, team, settings, `/s/` page. New: Settings → **API keys** (table: name, prefix, scopes, folders, last used, expires; Create dialog with scopes checkboxes, folder picker, expiry; one-time secret dialog with Copy and a warning), Settings → **Webhooks** (list, deliveries table). Team → **Access** tab: whole-Drive grid (Can see / Can edit) and **Folder access** below it — shared folders listed as *name · Drive · path* with a Can edit checkbox and Remove, **Add folders…** opens the folder picker, Save sends the whole list (prd F24). A Drive where the person only has folder grants shows "Shared folders only" instead of a storage bar; a person with no grants sees "You don't have access to any folders yet. Ask the owner to share one with you."

Every list screen has a loading skeleton, an empty state and an error state.

## 4. Layout and responsive

Breakpoints 375 / 768 / 1024 / 1440. Grid: nav 248 px | main 1fr | details pane 320 px (hidden by default). ≤ 1024 px: nav becomes a slide-over drawer, details pane a bottom sheet, command bar labels collapse into "…". ≤ 768 px: tiles become a single-column list, address bar shows only the current folder. Touch targets ≥ 44 px on touch devices (items 36 px with pointer: fine). No horizontal scroll at 375 px.

## 5. Accessibility

Contrast ≥ 4.5:1 for text in both themes. Items view is a `grid` with roving tabindex; arrow keys move focus; `aria-selected` on selection; tree uses `role=tree` with `aria-expanded`; breadcrumbs `aria-current`. Every icon button has `aria-label` and tooltip. Focus visible (`.od-focus`). Toasts `role=status`. Drive colour always appears with its label.

## 6. Images and media

Thumbnails come from `/api/v1/files/:id/thumbnail?size=s|m|l` (s = 64, m = 256, l = 1024 px), lazy-loaded with `loading="lazy"` and only for visible items. Alt text = file name. No marketing imagery.

## 7. Admin-editable settings

| Setting | Stored in | Who can edit | Default |
|---|---|---|---|
| Copy link default (edit/view) | settings `copy_link_default` | admin | edit |
| Edit-link expiry | settings `edit_link_expiry_days` | admin | never |
| Upload max size | settings `upload_max_bytes` | admin | 5 GB |
| Blocked upload extensions | settings `upload_blocked_ext` | admin | exe, bat, cmd, msi, scr, ps1, vbs, jar |
| Signed link default/max seconds | settings `signed_link_default_s` / `_max_s` | admin | 3600 / 86400 |
| Theme (system/light/dark), default view, sort | user preference (localStorage) | each user | system / tiles / name |
| Drive label and colour | drive_accounts | admin | Google email / rotation |

Changes apply without a redeploy and are written to `audit_log`.

## 8. Content and tone

Windows wording: "New folder", "Cut", "Copy", "Paste", "Rename", "Share", "Delete", "Properties", "This folder is empty". Errors say what happened and what to do: "Couldn't load this folder. Check your connection and try again." Destructive actions confirm only when not undoable (Delete moves to Drive trash and shows an Undo toast).
