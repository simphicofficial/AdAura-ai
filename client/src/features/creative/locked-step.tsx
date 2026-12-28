import Link from "next/link";
import { StatePanel } from "@/components/app/state-panel";
import { Button } from "@/components/ui/button";
import type { CampaignDetail } from "@/features/shared/api-types";

/** Shown in place of a step that is opened before the plan is approved. */
export function LockedStep({ campaign }: { campaign: CampaignDetail }) {
  const planned = campaign.stage !== "brief";
  return (
    <section className="campaign-panel">
      <StatePanel
        kind="permission"
        title={
          <>
            Approve your <em>plan first.</em>
          </>
        }
        description={
          planned
            ? "Photos and ads are made from the approved plan. Review it, approve it, then come back here."
            : "Photos and ads are made from an approved plan, and this campaign has none yet."
        }
        actions={
          <Button asChild>
            <Link href={`/campaigns/${campaign.id}${planned ? "/plan" : ""}`}>{planned ? "Go to the plan" : "Go to the brief"}</Link>
          </Button>
        }
      />
    </section>
  );
}
