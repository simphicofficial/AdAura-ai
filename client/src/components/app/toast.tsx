"use client";

import { useEffect, useSyncExternalStore } from "react";

type Kind = "info" | "success" | "warning";
type Message = { text: string; kind: Kind; at: number };

let current: Message | null = null;
const listeners = new Set<() => void>();
const show = (next: Message | null) => {
  current = next;
  listeners.forEach((refresh) => refresh());
};
const subscribe = (refresh: () => void) => {
  listeners.add(refresh);
  return () => void listeners.delete(refresh);
};

/** A short message at the bottom of the screen, as the prototype's `toast()`. */
export const toast = (text: string, kind: Kind = "info") => show({ text, kind, at: Date.now() });

const signs: Record<Kind, string> = { info: "i", success: "✓", warning: "!" };

/** Where toasts appear. Mount once per section of the app. */
export function Toaster() {
  const message = useSyncExternalStore(subscribe, () => current, () => null);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => show(null), 4500);
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <div role="status" className="pointer-events-none fixed inset-x-4 bottom-[22px] z-[99] grid justify-items-center">
      {message && (
        <p key={message.at} className="flex max-w-full items-center gap-3 rounded-[15px] bg-onyx px-[19px] py-[13px] text-sm font-medium text-white shadow-[0_10px_42px_#16161a26] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2">
          <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-seashell font-semibold text-rusty-spice">
            {signs[message.kind]}
          </span>
          {message.text}
        </p>
      )}
    </div>
  );
}
