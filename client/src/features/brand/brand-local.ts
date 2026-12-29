import { useSyncExternalStore } from "react";

const changed = "adaura-brand-preview";
function subscribe(refresh: () => void) {
  window.addEventListener(changed, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    window.removeEventListener(changed, refresh);
    window.removeEventListener("storage", refresh);
  };
}

// Browser-only values are isolated by the signed-in user and active organization.
export function useLocalValue(key: string) {
  return useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(key); } catch { return null; }
  }, () => null);
}

/** Several values of one scope at once, as a JSON list in the order of `ids`. */
export function useLocalValues(scope: string | null, ids: string[]) {
  return useSyncExternalStore(subscribe, () => {
    if (!scope) return null;
    try { return JSON.stringify(ids.map((id) => localStorage.getItem(`${scope}:${id}`))); } catch { return null; }
  }, () => null);
}

export function remember(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    window.dispatchEvent(new Event(changed));
    return true;
  } catch {
    return false;
  }
}
