"use client";

import { useEffect, useEffectEvent } from "react";

/** A menu link asking a section further down the page to open one of its items. */
export type Show = { tab?: "performance" | "ads" | "brand" | "publish"; look?: number; question?: number; panel?: number };

const EVENT = "landing:show";

export function show(detail: Show) {
  window.dispatchEvent(new CustomEvent<Show>(EVENT, { detail }));
}

export function useShow(handle: (detail: Show) => void) {
  const onShow = useEffectEvent(handle);
  useEffect(() => {
    const listener = (event: Event) => onShow((event as CustomEvent<Show>).detail);
    window.addEventListener(EVENT, listener);
    return () => window.removeEventListener(EVENT, listener);
  }, []);
}

/** Entrance used when an item changes or scrolls into view; nothing under reduced motion. */
export function lift(element: Element | null, delay = 0) {
  if (!element || !window.matchMedia("(prefers-reduced-motion: no-preference)").matches) return;
  element.animate(
    [{ opacity: 0, transform: "translateY(18px)" }, { opacity: 1, transform: "none" }],
    { duration: 650, delay, easing: "cubic-bezier(.2,.75,.22,1)", fill: "backwards" },
  );
}
