"use client";
// Purpose: PDF viewer on PDF.js (prd F5, F27). It fetches only the byte ranges it needs (the content route supports
// Range), so page 1 appears before a large PDF has finished downloading; pages render as they scroll into view.
// Google's thumbnail of page 1 is shown until then. "Open full viewer" keeps the browser's own viewer (search, print).
import * as React from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { ExternalLink, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useElementWidth } from "@/components/explorer/use-media";
import { FileItem } from "@/lib/types";

interface PdfViewerProps {
  file: FileItem;
  src: string;
  /** Large thumbnail (page 1) shown until the first page is drawn. */
  previewSrc?: string;
}

const RANGE_CHUNK_BYTES = 256 * 1024;
const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const PAGE_GAP_PX = 12;
const MAX_PIXEL_RATIO = 2;

type PdfJs = typeof import("pdfjs-dist");
let pdfjsPromise: Promise<PdfJs> | null = null;

function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= import("pdfjs-dist").then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    return pdfjs;
  });
  return pdfjsPromise;
}

function usePdfDocument(src: string) {
  const [doc, setDoc] = React.useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | undefined;
    loadPdfJs()
      .then((pdfjs) => {
        if (cancelled) return null;
        const task = pdfjs.getDocument({
          url: src,
          withCredentials: true,
          rangeChunkSize: RANGE_CHUNK_BYTES,
          disableAutoFetch: true, // only the pages being looked at
          disableStream: true,
          isEvalSupported: false, // the CSP forbids eval in production
        });
        destroy = () => void task.destroy();
        return task.promise;
      })
      .then((d) => { if (d && !cancelled) setDoc(d); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [src]);
  return { doc, failed };
}

function PdfPage({ doc, pageNumber, width, estimateHeight, onDrawn }: { doc: PDFDocumentProxy; pageNumber: number; width: number; estimateHeight: number; onDrawn?: () => void }) {
  const holder = React.useRef<HTMLDivElement>(null);
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = React.useState(pageNumber === 1);
  const [height, setHeight] = React.useState(estimateHeight);

  React.useEffect(() => {
    const el = holder.current;
    if (!el || visible) return;
    // Start a page a screen before it scrolls into view.
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setVisible(true); }, { rootMargin: "100% 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  React.useEffect(() => {
    if (!visible || width <= 0) return;
    let task: RenderTask | null = null;
    let cancelled = false;
    void doc.getPage(pageNumber).then((page) => {
      const c = canvas.current;
      if (cancelled || !c) return;
      const cssScale = width / page.getViewport({ scale: 1 }).width;
      const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
      const viewport = page.getViewport({ scale: cssScale * ratio });
      c.width = Math.floor(viewport.width);
      c.height = Math.floor(viewport.height);
      c.style.width = `${width}px`;
      c.style.height = `${viewport.height / ratio}px`;
      setHeight(viewport.height / ratio);
      const ctx = c.getContext("2d");
      if (!ctx) return;
      task = page.render({ canvasContext: ctx, viewport });
      return task.promise.then(() => { if (!cancelled) onDrawn?.(); });
    }).catch(() => undefined); // a cancelled render rejects; the page simply stays blank until scrolled again
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, pageNumber, visible, width, onDrawn]);

  return (
    <div ref={holder} className="mx-auto bg-white shadow-md" style={{ width, minHeight: height }}>
      <canvas ref={canvas} aria-label={`Page ${pageNumber}`} role="img" />
    </div>
  );
}

export function PdfViewer({ file, src, previewSrc }: PdfViewerProps) {
  const { doc, failed } = usePdfDocument(src);
  const [zoom, setZoom] = React.useState(1);
  const [firstDrawn, setFirstDrawn] = React.useState(false);
  const [aspect, setAspect] = React.useState(1.414); // A4 until page 1 is known
  const [measureRef, available] = useElementWidth<HTMLDivElement>();
  const onFirstDrawn = React.useCallback(() => setFirstDrawn(true), []);

  React.useEffect(() => {
    if (!doc) return;
    void doc.getPage(1).then((p) => {
      const v = p.getViewport({ scale: 1 });
      setAspect(v.height / v.width);
    }).catch(() => undefined);
  }, [doc]);

  const fitWidth = Math.max(0, Math.min(available - 32, 1000));
  const width = Math.round(fitWidth * zoom);
  const zoomIndex = ZOOM_STEPS.indexOf(zoom);

  if (failed) {
    return (
      <div className="flex flex-col items-center gap-3 text-on-scrim">
        <p>This PDF couldn&apos;t be shown here.</p>
        <a className="underline" href={src} target="_blank" rel="noopener noreferrer">Open in the browser&apos;s PDF viewer</a>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex shrink-0 items-center justify-center gap-1 pb-2 text-sm text-on-scrim/80">
        <Button variant="ghost" size="icon" className="text-on-scrim/80 hover:bg-on-scrim/10 hover:text-on-scrim" disabled={zoomIndex <= 0} onClick={() => setZoom(ZOOM_STEPS[zoomIndex - 1] ?? zoom)} aria-label="Zoom out">
          <Minus className="h-4 w-4" />
        </Button>
        <span className="w-14 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
        <Button variant="ghost" size="icon" className="text-on-scrim/80 hover:bg-on-scrim/10 hover:text-on-scrim" disabled={zoomIndex >= ZOOM_STEPS.length - 1} onClick={() => setZoom(ZOOM_STEPS[zoomIndex + 1] ?? zoom)} aria-label="Zoom in">
          <Plus className="h-4 w-4" />
        </Button>
        {doc && <span className="mx-2">{doc.numPages} {doc.numPages === 1 ? "page" : "pages"}</span>}
        <a className="ml-2 inline-flex items-center gap-1 rounded px-2 py-1 hover:bg-on-scrim/10" href={src} target="_blank" rel="noopener noreferrer" title="Browser viewer with search and print">
          <ExternalLink className="h-4 w-4" aria-hidden /> Open full viewer
        </a>
      </div>
      <div ref={measureRef} className="od-scroll relative min-h-0 flex-1 overflow-auto" aria-label={file.name}>
        {!firstDrawn && (
          <div className="pointer-events-none absolute inset-0 flex items-start justify-center pt-2" aria-hidden>
            {previewSrc ? (
              // Google's page-1 thumbnail: visible the instant the viewer opens.
              <img src={previewSrc} alt="" className="bg-white shadow-md" style={{ width: fitWidth || undefined }} />
            ) : (
              <div className="mt-8 text-on-scrim/70">Loading…</div>
            )}
          </div>
        )}
        {doc && width > 0 && (
          <div className="flex flex-col py-2" style={{ gap: PAGE_GAP_PX }}>
            {Array.from({ length: doc.numPages }, (_, i) => (
              <PdfPage key={i} doc={doc} pageNumber={i + 1} width={width} estimateHeight={width * aspect} onDrawn={i === 0 ? onFirstDrawn : undefined} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
