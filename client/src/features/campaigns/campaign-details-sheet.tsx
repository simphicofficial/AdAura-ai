"use client";

import { useRouter, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

/** The chosen campaign's details beside the list. Open while the address names a campaign. */
export function CampaignDetailsSheet({ campaignId, children }: { campaignId: string; children: ReactNode }) {
  const router = useRouter();
  const params = useSearchParams();

  function close() {
    const next = new URLSearchParams(params);
    next.delete("campaign");
    router.replace(next.size ? `/campaigns?${next}` : "/campaigns", { scroll: false });
  }

  return (
    <Sheet open onOpenChange={(open) => !open && close()}>
      <SheetContent
        className="w-full gap-0 overflow-y-auto p-3 pt-12 sm:max-w-md"
        aria-describedby={undefined}
        // Opened from the address, so there is no trigger to hand focus back to: use the row's menu.
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          document.querySelector<HTMLElement>(`[data-campaign-menu="${campaignId}"]`)?.focus();
        }}
      >
        <SheetTitle className="sr-only">Campaign details</SheetTitle>
        {children}
      </SheetContent>
    </Sheet>
  );
}
