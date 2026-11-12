import * as React from "react";
import { FileItem } from "@/lib/types";

interface VideoPlayerProps {
  file: FileItem;
  src: string;
  /** Still frame shown until the video starts. */
  poster?: string;
}

export function VideoPlayer({ src, poster }: VideoPlayerProps) {
  const videoRef = React.useRef<HTMLVideoElement>(null);

  // Speed and PiP controls can be handled via native controls or custom overlay if preferred,
  // native controls usually provide PiP and playback rate.

  return (
    <div className="w-full h-full flex items-center justify-center bg-scrim">
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        preload="auto"
        controls
        autoPlay
        className="max-w-full max-h-full"
      />
    </div>
  );
}
