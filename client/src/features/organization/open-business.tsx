"use client";

import { useClerk } from "@clerk/nextjs";
import { useEffect, useRef } from "react";
import { Spinner } from "@/components/ui/spinner";

/**
 * Makes the business an email is about the open one, then goes to the page the email meant. For
 * somebody who has left that business, the page opens in the one they have open now.
 */
export function OpenBusiness({ business, to }: { business: string; to: string }) {
  const { loaded, setActive } = useClerk();
  const started = useRef(false);

  useEffect(() => {
    if (!loaded || started.current) return;
    started.current = true;
    setActive({ organization: business })
      .catch(() => undefined)
      .finally(() => window.location.replace(to));
  }, [loaded, setActive, business, to]);

  return (
    <main className="grid min-h-svh place-content-center justify-items-center gap-3 text-muted-foreground">
      <Spinner />
      <p role="status">Opening your business…</p>
    </main>
  );
}
