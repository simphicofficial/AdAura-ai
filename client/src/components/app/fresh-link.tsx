"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";

/**
 * A link that promises the latest data. Pages visited in the last 30 seconds are otherwise shown as they
 * were (`staleTimes` in next.config.ts), so this one lets go of them first.
 */
export function FreshLink(props: Omit<ComponentProps<typeof Link>, "onClick">) {
  const router = useRouter();
  return <Link {...props} onClick={() => router.refresh()} />;
}
