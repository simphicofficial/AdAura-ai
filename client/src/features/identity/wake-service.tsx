"use client";

import { useEffect } from "react";

/**
 * Lets a sleeping API start while somebody signs in (D79). A beacon, because a server action would hold back
 * the ones Clerk sends to finish the sign-in, and only from the browser, so that link previews wake nothing.
 */
export function WakeService() {
  useEffect(() => void navigator.sendBeacon("/live/wake"), []);
  return null;
}
