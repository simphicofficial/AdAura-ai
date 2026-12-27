"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { CardSkeleton, LoadingRegion } from "@/components/app/skeletons";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { readCampaignDetails, type CampaignDetails } from "./actions";
import { CampaignInspector } from "./campaign-inspector";

/**
 * The chosen campaign's details beside the list, open while the address names a campaign. The panel reads its
 * own data, so it opens at once and the list is not read again to show or close it.
 */
export function CampaignDetailsSheet() {
  const id = useSearchParams().get("campaign");
  return id ? <DetailsPanel key={id} id={id} /> : null;
}

function close() {
  const next = new URLSearchParams(window.location.search);
  next.delete("campaign");
  window.history.replaceState(null, "", next.size ? `/campaigns?${next}` : "/campaigns");
}

function DetailsPanel({ id }: { id: string }) {
  const [found, setFound] = useState<CampaignDetails | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void readCampaignDetails(id)
      // Offline, or the request never reached the server.
      .catch((): CampaignDetails => ({ state: "failed" }))
      .then((result) => current && setFound(result));
    return () => {
      current = false;
    };
  }, [id, attempt]);

  function retry() {
    setFound(null);
    setAttempt((n) => n + 1);
  }

  return (
    <Sheet open onOpenChange={(open) => !open && close()}>
      <SheetContent
        className="w-full gap-0 overflow-y-auto p-3 pt-12 sm:max-w-md"
        aria-describedby={undefined}
        // Opened from the address, so there is no trigger to hand focus back to: use the row's menu.
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          document.querySelector<HTMLElement>(`[data-campaign-menu="${CSS.escape(id)}"]`)?.focus();
        }}
      >
        <SheetTitle className="sr-only">Campaign details</SheetTitle>
        {!found ? (
          <LoadingRegion label="Loading campaign details…">
            <CardSkeleton lines={7} />
          </LoadingRegion>
        ) : found.state === "ok" ? (
          <CampaignInspector campaign={found.campaign} plan={found.plan} planUnread={found.planUnread} />
        ) : found.state === "not_found" ? (
          <p className="p-3 text-sm text-muted-foreground">Campaign not found. It may belong to another business or have been removed.</p>
        ) : (
          <div role="alert" className="grid justify-items-start gap-3 p-3 text-sm">
            <p>We couldn&apos;t load these details.</p>
            <Button variant="outline" size="sm" onClick={retry}>
              Try again
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
