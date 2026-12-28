import Link from "next/link";
import type { ReactNode } from "react";
import { FormMessage } from "@/components/app/page";
import { ArrowIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { CampaignDetail, PlanList, PlanOut } from "@/features/shared/api-types";
import { newIdempotencyKey } from "@/server/actions";
import { DecisionForms } from "./decision-forms";

function DecisionCard({ title, waiting, children }: { title: string; waiting?: boolean; children: ReactNode }) {
  return (
    <section aria-label="Plan decision" className={waiting ? "pv-box pv-decision waiting" : "pv-box pv-decision"}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** What the newest plan version waits for: a decision, the next step, or a new draft. */
export function PlanDecision({ campaign, plans, plan }: { campaign: CampaignDetail; plans: PlanList; plan: PlanOut }) {
  const home = `/campaigns/${campaign.id}`;
  if (campaign.stage === "plan_review") {
    return (
      <DecisionCard waiting title={campaign.can_edit ? "Approve this plan?" : "Waiting for approval"}>
        {campaign.can_edit ? (
          <>
            <p>You’ll add photos next. Approving spends nothing.</p>
            <DecisionForms campaignId={campaign.id} plan={plan} approveKey={newIdempotencyKey()} rejectKey={newIdempotencyKey()} />
          </>
        ) : (
          <FormMessage tone="info" role="note">Only an Owner or Editor can approve this plan.</FormMessage>
        )}
      </DecisionCard>
    );
  }
  const approved = plans.decisions.some(
    (d) => d.gate === "g1" && d.decision === "approved" && d.standing && d.target_version === plan.version,
  );
  return (
    <DecisionCard title={approved ? "Plan approved" : "Not approved"}>
      <p>{campaign.guide.next_action}</p>
      <Button asChild>
        {approved ? <Link href={`${home}/products`}>Continue to photos<ArrowIcon data-icon="inline-end" /></Link> : <Link href={home}>Go to the brief</Link>}
      </Button>
    </DecisionCard>
  );
}
