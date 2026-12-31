import type { ReactNode } from "react";
import { FreshLink } from "@/components/app/fresh-link";
import { FormMessage } from "@/components/app/page";
import { BillingHint } from "@/features/campaigns/billing-hint";
import type { ActionState } from "@/server/actions";

/** Refusals that mean the plan on screen is no longer the one to act on. */
const OUTDATED = new Set(["stale_version", "not_reviewable", "idempotency_conflict"]);

/** Why an edit or a decision was refused, with the way on from there. */
export function PlanRefusal({ state, campaignId, children }: { state: ActionState; campaignId: string; children?: ReactNode }) {
  return (
    <div aria-live="polite" className="empty:hidden">
      {state.status === "error" && (
        <FormMessage tone="error" role="alert">
          <p>
            {state.message}{" "}
            {OUTDATED.has(state.code ?? "") && <FreshLink href={`/campaigns/${campaignId}/plan`}>Load the latest plan</FreshLink>}
          </p>
          {children}
          <BillingHint code={state.code} />
        </FormMessage>
      )}
    </div>
  );
}
