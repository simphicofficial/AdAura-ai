"use client";

import { useEffect, useRef } from "react";
import { toast } from "@/components/app/toast";
import { type Backdrop, drawScene, paintBackdrop, type Scene } from "./studio-canvas";

/** The picture being made, drawn again whenever its photo, model, background or text changes. */
export function Artboard({ scene, label }: { scene: Scene; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const signature = JSON.stringify(scene);
  useEffect(() => {
    let stale = false;
    drawScene(canvas.current!, JSON.parse(signature) as Scene, () => stale).catch(() => {
      if (!stale) toast("A picture could not be loaded. Reload to try again.", "warning");
    });
    return () => {
      stale = true;
    };
  }, [signature]);
  return <canvas ref={canvas} role="img" aria-label={label} width={1080} height={1350} />;
}

export function BackdropSwatch({ backdrop }: { backdrop: Backdrop }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { from, to, turn, picture } = backdrop;
  useEffect(() => {
    if (canvas.current) paintBackdrop(canvas.current.getContext("2d")!, { name: "", from, to, turn }, 300, 190);
  }, [from, to, turn, picture]);
  // A data: address kept in this browser, which the image optimizer cannot read.
  // eslint-disable-next-line @next/next/no-img-element
  return picture ? <img src={picture} alt="" /> : <canvas ref={canvas} width={300} height={190} aria-hidden="true" />;
}
