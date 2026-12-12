"use client";

import { LoaderCircle } from "lucide-react";
import { useLinkStatus } from "next/link";
import { cn } from "@/lib/utils";

/**
 * Placed inside a `<Link>`: a small spinner while that link's navigation is pending, so a tab or
 * nav item answers the click at once even when the next view still waits for data. A short CSS
 * delay keeps fast navigations from flickering.
 */
export function LinkPending({ className }: { className?: string }) {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <LoaderCircle
      aria-hidden="true"
      className={cn("link-pending size-3.5 shrink-0", className)}
    />
  );
}
