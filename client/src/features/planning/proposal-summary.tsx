import { Facts } from "@/components/app/page";
import type { PlanOut } from "@/features/shared/api-types";
import { formatDay, PLACEMENT } from "@/features/shared/format";
import { BudgetHero } from "./budget-hero";

/** A plan version shown read-only: for a Viewer, or once the plan is approved. */
export function ProposalSummary({ plan }: { plan: PlanOut }) {
  const brief = plan.brief;
  return (
    <div className="grid gap-4">
      <BudgetHero plan={plan} amountMinor={brief.budget.amount_minor} />
      <Facts
        items={[
          { label: "Audience", value: brief.audience },
          { label: "Placement", value: PLACEMENT },
          { label: "Dates", value: `${formatDay(brief.starts_on)} – ${formatDay(brief.ends_on)}` },
          { label: "Tone", value: brief.tone },
          { label: "Hashtags", value: brief.hashtags.join(" ") || "None" },
          { label: "Version", value: plan.version },
        ]}
      />
    </div>
  );
}
