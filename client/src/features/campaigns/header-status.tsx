"use client";

import { CircleCheck } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";

let words: string | null = null;
const listeners = new Set<() => void>();
const subscribe = (refresh: () => void) => {
  listeners.add(refresh);
  return () => void listeners.delete(refresh);
};
function set(next: string | null) {
  if (words === next) return;
  words = next;
  listeners.forEach((refresh) => refresh());
}

/** Shows `text` in the campaign header while the calling form is open. Null keeps the page's own words. */
export function useHeaderStatus(text: string | null) {
  useEffect(() => set(text), [text]);
  useEffect(() => () => set(null), []);
}

/** The quiet line beside the campaign's title: what is saved, or which version is shown. */
export function HeaderStatus({ children }: { children: string }) {
  const live = useSyncExternalStore(subscribe, () => words, () => null);
  return (
    <span role="status" className="campaign-status">
      <CircleCheck aria-hidden="true" className="size-[15px]" strokeWidth={1.75} />
      {live ?? children}
    </span>
  );
}
