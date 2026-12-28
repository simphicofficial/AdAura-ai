"use client";

import { useEffect, useState } from "react";

export type PictureSize = { width: number; height: number } | "loading" | "unavailable";

/** A picture's own size in pixels, read by the browser. */
export function usePictureSize(src: string | undefined): PictureSize {
  const [found, setFound] = useState<{ src: string; size: PictureSize } | null>(null);
  useEffect(() => {
    if (!src) return;
    const image = new Image();
    image.onload = () => setFound({ src, size: { width: image.naturalWidth, height: image.naturalHeight } });
    image.onerror = () => setFound({ src, size: "unavailable" });
    image.src = src;
    return () => {
      image.onload = image.onerror = null;
    };
  }, [src]);
  if (!src) return "unavailable";
  return found?.src === src ? found.size : "loading";
}
