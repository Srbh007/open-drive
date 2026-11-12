"use client";
// Purpose: full-screen file viewer with previous/next; picks a viewer by file kind.
import * as React from "react";
import dynamic from "next/dynamic";
import { FileItem, DriveSummary } from "@/lib/types";
import { driveColor } from "@/lib/drive-color";
import { getViewerKind, canEditInGoogle } from "@/lib/viewers";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { X, ChevronLeft, ChevronRight, Copy, Download, Pencil } from "lucide-react";
import { ImageViewer } from "./ImageViewer";
import { FallbackViewer } from "./FallbackViewer";
import { API } from "@/lib/api-routes";
import { preloadPreview, prefetchFile, viewUrl } from "@/lib/prefetch-file";

// Heavy viewers (SheetJS, Shiki, docx-preview) load only when a file of that kind is opened (performance.md #3).
const loading = () => <div className="text-on-scrim/70">Loading…</div>;
const VideoPlayer = dynamic(() => import("./VideoPlayer").then((m) => m.VideoPlayer), { ssr: false, loading });
const PdfViewer = dynamic(() => import("./PdfViewer").then((m) => m.PdfViewer), { ssr: false, loading });
const DocxViewer = dynamic(() => import("./DocxViewer").then((m) => m.DocxViewer), { ssr: false, loading });
const SheetViewer = dynamic(() => import("./SheetViewer").then((m) => m.SheetViewer), { ssr: false, loading });
const CodeViewer = dynamic(() => import("./CodeViewer").then((m) => m.CodeViewer), { ssr: false, loading });

interface ViewerModalProps {
  files: FileItem[];
  currentIndex: number;
  drives: DriveSummary[];
  isOpen: boolean;
  onClose: () => void;
  onChangeIndex: (index: number) => void;
  onAction: (action: string, file: FileItem) => void;
  /** Signed-in user's id: makes the file URL cacheable per person (see prefetch-file.ts). */
  userId?: string;
}

const PARSE_LIMIT_BYTES: Record<string, number> = { code: 2 * 1024 * 1024, docx: 25 * 1024 * 1024, sheet: 20 * 1024 * 1024 };

export function ViewerModal({ files, currentIndex, drives, isOpen, onClose, onChangeIndex, onAction, userId }: ViewerModalProps) {
  // The files before and after the open one load in the background, so the arrow keys feel instant (prd F27).
  const prev = files[currentIndex - 1];
  const next = files[currentIndex + 1];
  React.useEffect(() => {
    if (!isOpen) return;
    for (const f of [next, prev]) {
      if (!f) continue;
      preloadPreview(f);
      prefetchFile(f, userId);
    }
  }, [isOpen, next, prev, userId]);

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen || files.length === 0 || currentIndex < 0 || currentIndex >= files.length) return;
      if (e.key === "ArrowLeft") onChangeIndex(Math.max(0, currentIndex - 1));
      if (e.key === "ArrowRight") onChangeIndex(Math.min(files.length - 1, currentIndex + 1));
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [currentIndex, files.length, onChangeIndex, onClose, isOpen]);

  if (!isOpen || files.length === 0 || currentIndex < 0 || currentIndex >= files.length) {
    return null;
  }

  const file = files[currentIndex];
  // Code, Word and Excel are parsed on the main thread; beyond these sizes they would freeze the tab, so offer Download.
  const parsedKind = getViewerKind(file.mimeType);
  const kind = file.size > (PARSE_LIMIT_BYTES[parsedKind] ?? Infinity) ? "fallback" : parsedKind;
  const drive = drives.find(d => d.id === file.driveAccountId);
  const srcUrl = viewUrl(file, userId);
  // Google's large thumbnail is shown the moment the viewer opens, until the real file is ready.
  const previewUrl = file.hasThumbnail ? API.fileThumbnail(file.id, "l") : undefined;

  let ViewerContent = <FallbackViewer file={file} onDownload={(f) => onAction("download", f)} />;
  if (kind === "image") ViewerContent = <ImageViewer key={file.id} file={file} src={srcUrl} previewSrc={previewUrl} />;
  else if (kind === "video") ViewerContent = <VideoPlayer file={file} src={srcUrl} poster={previewUrl} />;
  else if (kind === "pdf") ViewerContent = <PdfViewer key={file.id} file={file} src={srcUrl} previewSrc={previewUrl} />;
  else if (kind === "docx") ViewerContent = <DocxViewer file={file} src={srcUrl} />;
  else if (kind === "sheet") ViewerContent = <SheetViewer file={file} src={srcUrl} />;
  else if (kind === "code") ViewerContent = <CodeViewer file={file} src={srcUrl} />;

  return (
    <Dialog open={isOpen} onOpenChange={(open: boolean) => !open && onClose()}>
      <DialogContent className="max-w-none w-screen h-screen m-0 p-0 rounded-none bg-scrim border-none flex flex-col hide-close-button">
        <DialogTitle className="sr-only">{file.title || file.name}</DialogTitle>
        {/* Top Toolbar */}
        <div className="h-14 flex items-center justify-between px-4 bg-scrim text-on-scrim/90 backdrop-blur z-50 shrink-0">
          <div className="flex items-center gap-3 overflow-hidden pr-4">
            {drive && <div className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: driveColor(drive.color) }} />}
            <span className="font-medium truncate">{file.title || file.name}</span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <Button variant="ghost" size="icon" className="text-on-scrim/80 hover:text-on-scrim hover:bg-on-scrim/10" onClick={() => onAction("copy-link", file)} title="Copy link">
              <Copy className="w-5 h-5" />
            </Button>
            <Button variant="ghost" size="icon" className="text-on-scrim/80 hover:text-on-scrim hover:bg-on-scrim/10" onClick={() => onAction("download", file)} title="Download">
              <Download className="w-5 h-5" />
            </Button>
            {canEditInGoogle(file.mimeType) && (
              <Button variant="ghost" size="icon" className="text-on-scrim/80 hover:text-on-scrim hover:bg-on-scrim/10" onClick={() => onAction("edit-google", file)} title="Edit in Google">
                <Pencil className="w-5 h-5" />
              </Button>
            )}
            <div className="w-px h-6 bg-on-scrim/20 mx-1" />
            <Button variant="ghost" size="icon" className="text-on-scrim/80 hover:text-on-scrim hover:bg-on-scrim/10" onClick={onClose} title="Close (Esc)">
              <X className="w-6 h-6" />
            </Button>
          </div>
        </div>

        {/* Viewer Area */}
        <div className="flex-1 relative flex items-center justify-center overflow-hidden">
          {currentIndex > 0 && (
            <Button
              variant="ghost"
              size="icon"
              className="absolute left-4 z-50 text-on-scrim/50 hover:text-on-scrim hover:bg-on-scrim/10 rounded-full w-12 h-12"
              onClick={(e) => { e.stopPropagation(); onChangeIndex(currentIndex - 1); }}
              aria-label="Previous file"
            >
              <ChevronLeft className="w-8 h-8" />
            </Button>
          )}

          <div className="w-full h-full flex items-center justify-center p-4">
             {ViewerContent}
          </div>

          {currentIndex < files.length - 1 && (
            <Button
              variant="ghost"
              size="icon"
              className="absolute right-4 z-50 text-on-scrim/50 hover:text-on-scrim hover:bg-on-scrim/10 rounded-full w-12 h-12"
              onClick={(e) => { e.stopPropagation(); onChangeIndex(currentIndex + 1); }}
              aria-label="Next file"
            >
              <ChevronRight className="w-8 h-8" />
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
