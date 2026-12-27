"use client";

import { useSyncExternalStore } from "react";
import { FormMessage } from "@/components/app/page";

function subscribe(notify: () => void) {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
}

/** A banner that shows only while the browser reports no connection. */
export function OfflineNotice() {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  if (online) return null;
  return (
    <FormMessage tone="warning" role="alert">
      You’re offline. Check your connection before saving: unsaved changes may be lost if you leave.
    </FormMessage>
  );
}
