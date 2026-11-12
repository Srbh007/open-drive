// Purpose: maps a file's MIME type / extension to an icon kind and a Windows-style type line ("ZIP archive").

export type FileKind =
  | "folder" | "image" | "video" | "audio" | "pdf" | "word" | "excel" | "powerpoint" | "archive"
  | "code" | "text" | "gdoc" | "gsheet" | "gslide" | "generic"

const EXACT: Record<string, FileKind> = {
  "application/vnd.google-apps.folder": "folder",
  "application/pdf": "pdf",
  "application/vnd.google-apps.document": "gdoc",
  "application/vnd.google-apps.spreadsheet": "gsheet",
  "application/vnd.google-apps.presentation": "gslide",
  "application/msword": "word",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "word",
  "application/vnd.ms-excel": "excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "excel",
  "text/csv": "excel",
  "application/vnd.ms-powerpoint": "powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "powerpoint",
  "application/zip": "archive",
  "application/x-zip-compressed": "archive",
  "application/x-7z-compressed": "archive",
  "application/x-rar-compressed": "archive",
  "application/vnd.rar": "archive",
  "application/gzip": "archive",
  "application/x-tar": "archive",
  "application/json": "code",
  "application/javascript": "code",
  "application/xml": "code",
  "text/html": "code",
  "text/css": "code",
  "text/javascript": "code",
}

const CODE_EXT = new Set(["js", "ts", "tsx", "jsx", "json", "html", "css", "py", "rb", "go", "rs", "java", "c", "cpp", "cs", "php", "sh", "yml", "yaml", "xml", "sql"])
const ARCHIVE_EXT = new Set(["zip", "7z", "rar", "gz", "tar", "tgz"])

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".")
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : ""
}

export function fileKind(mimeType: string, name = "", isFolder = false): FileKind {
  if (isFolder) return "folder"
  const exact = EXACT[mimeType]
  if (exact) return exact
  if (mimeType.startsWith("image/")) return "image"
  if (mimeType.startsWith("video/")) return "video"
  if (mimeType.startsWith("audio/")) return "audio"
  const ext = extensionOf(name)
  if (ARCHIVE_EXT.has(ext)) return "archive"
  if (CODE_EXT.has(ext)) return "code"
  if (mimeType.startsWith("text/")) return "text"
  return "generic"
}

const KIND_LABEL: Partial<Record<FileKind, string>> = {
  folder: "File folder",
  pdf: "PDF document",
  word: "Microsoft Word Document",
  excel: "Microsoft Excel Worksheet",
  powerpoint: "Microsoft PowerPoint Presentation",
  gdoc: "Google Docs document",
  gsheet: "Google Sheets spreadsheet",
  gslide: "Google Slides presentation",
  text: "Text Document",
}

const MEDIA_WORD: Partial<Record<FileKind, string>> = { image: "image", video: "video", audio: "audio", archive: "archive" }

/** "ZIP archive", "MP4 video", "JPEG image", "File folder", "PSD File"… */
export function typeLabel(mimeType: string, name = "", isFolder = false): string {
  const kind = fileKind(mimeType, name, isFolder)
  if (mimeType === "text/csv") return "CSV file"
  const fixed = KIND_LABEL[kind]
  if (fixed) return fixed
  const ext = extensionOf(name)
  const media = MEDIA_WORD[kind]
  if (media) return `${(ext || mimeType.split("/")[1] || "").toUpperCase()} ${media}`.trim()
  return ext ? `${ext.toUpperCase()} File` : "File"
}
