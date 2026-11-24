// Purpose: Word preview with docx-preview; output is sanitized because uploaded documents are untrusted.
import * as React from "react";
import { FileItem } from "@/lib/types";
import { renderAsync } from "docx-preview";
import { sanitizeRenderedDom } from "@/lib/sanitize-dom";

interface DocxViewerProps {
  file: FileItem;
  src: string;
}

export function DocxViewer({ src }: DocxViewerProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);

    async function loadDocx() {
      try {
        const res = await fetch(src);
        if (!res.ok) throw new Error("Failed to fetch docx");
        const arrayBuffer = await res.arrayBuffer();
        if (active && containerRef.current) {
          // Render off-screen first, make it inert, then show it: an uploaded .docx is untrusted input.
          const staging = document.createElement("div");
          await renderAsync(arrayBuffer, staging, undefined, {
            inWrapper: false,
            ignoreWidth: false,
            ignoreHeight: false,
            ignoreFonts: true, // embedded @font-face rules are dropped by sanitizeRenderedDom anyway; don't build them
            breakPages: true,
            renderAltChunks: false, // altChunks become same-origin <iframe srcdoc> (script execution)
          });
          sanitizeRenderedDom(staging);
          if (!active) return;
          containerRef.current.replaceChildren(...Array.from(staging.childNodes));
          setLoading(false);
        }
      } catch {
        if (active) {
          setError(true);
          setLoading(false);
        }
      }
    }
    loadDocx();

    return () => { active = false; };
  }, [src]);

  return (
    <div className="w-full h-full bg-card overflow-auto rounded text-foreground relative flex justify-center">
      {loading && <div className="absolute inset-0 flex items-center justify-center bg-card/80 z-10 text-muted-foreground">Loading document...</div>}
      {error && <div className="absolute inset-0 flex items-center justify-center bg-card z-10 text-danger">Failed to render document. Please try downloading it.</div>}
      <div ref={containerRef} className="max-w-[800px] w-full p-4" />
    </div>
  );
}
