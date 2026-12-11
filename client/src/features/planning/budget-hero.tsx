import { DecisionPanel, Eyebrow } from "@/components/app/page";
import type { PlanOut } from "@/features/shared/api-types";
import { formatMoney } from "@/features/shared/format";
import type { ReactNode } from "react";

/** The plan's idea and total budget on a dark panel: the thing being decided. */
export function BudgetHero({ plan, amountMinor, children }: { plan: PlanOut; amountMinor: number; children?: ReactNode }) {
  const brief = plan.brief;
  return (
    <DecisionPanel className="gap-3 p-5 md:p-5">
      <div className="space-y-1">
        <p className="font-medium">{brief.key_message}</p>
        <p className="text-sm text-panel-muted">{brief.rationale}</p>
      </div>
      <div className="border-t border-panel-border pt-3">
        <Eyebrow className="text-panel-muted">Proposed campaign budget</Eyebrow>
        <p className="font-heading text-3xl font-semibold tracking-tight tabular-nums">{formatMoney(amountMinor, brief.budget.currency)}</p>
        {children}
      </div>
    </DecisionPanel>
  );
}
