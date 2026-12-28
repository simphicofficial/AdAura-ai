import Link from "next/link";
import type { ReactNode } from "react";
import { FormMessage, SectionTitle } from "@/components/app/page";
import { ArrowIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { CampaignDetail, PlanList, PlanOut } from "@/features/shared/api-types";
import { newIdempotencyKey } from "@/server/actions";
import { DecisionForms } from "./decision-forms";

function DecisionCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card aria-label="Plan decision" role="region" className="flex-1 justify-center">
      <CardContent className="grid min-w-0 gap-4">
        <SectionTitle>{title}</SectionTitle>
        {children}
      </CardContent>
    </Card>
  );
}

/** What the newest plan version waits for: a decision, the next step, or a new draft. */
export function PlanDecision({ campaign, plans, plan }: { campaign: CampaignDetail; plans: PlanList; plan: PlanOut }) {
  const home = `/campaigns/${campaign.id}`;
  if (campaign.stage === "plan_review") {
    return (
      <DecisionCard title={campaign.can_edit ? "Approve this plan?" : "Waiting for approval"}>
        {campaign.can_edit ? (
          <>
            <p className="-mt-2.5 text-muted-foreground">You’ll add photos next. Approving spends nothing.</p>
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
      <p className="-mt-2.5 text-muted-foreground">{campaign.guide.next_action}</p>
      <Button asChild className="w-full rounded-pill">
        {approved ? <Link href={`${home}/products`}>Continue to photos<ArrowIcon data-icon="inline-end" /></Link> : <Link href={home}>Go to the brief</Link>}
      </Button>
    </DecisionCard>
  );
}
