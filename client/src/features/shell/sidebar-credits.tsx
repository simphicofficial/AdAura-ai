import { CreditsCard } from "@/components/app/nav";
import { planName } from "@/features/billing/plan-name";
import { getWorkspace } from "./workspace";

/** Credits the business can still spend: what is left this month plus top-ups. Opens Billing. */
export async function SidebarCredits() {
  const usage = (await getWorkspace())?.usage;
  return (
    <CreditsCard
      href="/billing"
      left={usage ? usage.monthly_credits + usage.top_up_credits : null}
      total={usage ? usage.monthly_credits_granted + usage.top_up_credits : undefined}
      plan={usage ? (usage.plan.name ? `${planName(usage.plan.name)} plan` : "No plan") : "Open Billing"}
    />
  );
}
