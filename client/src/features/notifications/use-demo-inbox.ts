"use client";

import { useAuth } from "@clerk/nextjs";
import { useSyncExternalStore } from "react";
import { notices } from "@/features/preview/sample";

const initial = notices.filter(n => n.unread).map(n => n.id).join(",");
const changes = "adaura-inbox-change";
const fallback = new Map<string, string>();

function subscribe(refresh: () => void) {
  window.addEventListener(changes, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    window.removeEventListener(changes, refresh);
    window.removeEventListener("storage", refresh);
  };
}

export function useDemoInbox() {
  const { userId, orgId } = useAuth();
  const key = userId && orgId ? `adaura-demo-inbox-v1:${userId}:${orgId}` : null;
  function snapshot() {
    if (!key) return initial;
    try { return fallback.get(key) ?? localStorage.getItem(key) ?? initial; }
    catch { return fallback.get(key) ?? initial; }
  }
  const raw = useSyncExternalStore(subscribe, snapshot, () => initial);
  const unread = new Set(notices.filter(n => raw.split(",").includes(n.id)).map(n => n.id));

  function mark(id?: string, asUnread = false) {
    if (!key) return;
    const ids = new Set(snapshot().split(",").filter(Boolean));
    if (!id) ids.clear();
    else if (asUnread) ids.add(id);
    else ids.delete(id);
    const value = [...ids].join(",");
    try { localStorage.setItem(key, value); fallback.delete(key); }
    catch { fallback.set(key, value); }
    window.dispatchEvent(new Event(changes));
  }
  return { unread, mark, key };
}
