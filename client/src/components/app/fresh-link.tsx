"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";

/**
 * Opens a page with its latest data, after a change whose action does not call `revalidatePath`. Pages
 * visited in the last 30 seconds are otherwise shown as they were (`staleTimes` in next.config.ts).
 * The refresh comes second, so it reads the page that opens and not the one that is left.
 */
export function openFresh(router: ReturnType<typeof useRouter>, href: string, how: "push" | "replace" = "push") {
  router[how](href);
  router.refresh();
}

/** A link that promises the latest data. It lets go of the kept pages before it opens. */
export function FreshLink(props: Omit<ComponentProps<typeof Link>, "onClick">) {
  const router = useRouter();
  return <Link {...props} onClick={() => router.refresh()} />;
}
