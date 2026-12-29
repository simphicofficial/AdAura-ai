import type { Metadata } from "next";
import { PageTitle } from "@/components/app/page";
import { BillingScreen } from "@/features/billing/billing-screen";
import { planName } from "@/features/billing/plan-name";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { getAuthorizedApiClient, getMe, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Billing" };

/** Plan, allowance and Paddle sandbox checkout for the active business (FR-128 to FR-140, D52). */
export default async function BillingPage() {
  let loaded;
  try {
    const client = await getAuthorizedApiClient();
    const [me, plans, usage, rates] = await Promise.all([
      getMe(),
      client.GET("/v1/billing/plans"),
      client.GET("/v1/billing/usage"),
      client.GET("/v1/billing/rates"),
    ]);
    loaded = { me, plans, usage, rates };
  } catch {
    return (
      <>
        <PageTitle className="mb-6">Billing</PageTitle>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }

  const { me, plans, usage, rates } = loaded;
  if (!me.data || !plans.data || !usage.data || !rates.data) {
    const failed = !me.data ? me : !plans.data ? plans : !usage.data ? usage : rates;
    return (
      <>
        <PageTitle className="mb-6">Billing</PageTitle>
        {routeFailure(toFailure(failed.response.status, failed.error))}
      </>
    );
  }

  const { plan, subscription } = usage.data;
  const waiting = subscription?.waiting_plan ?? null;
  return (
    <BillingScreen
      plans={plans.data.plans.map((p) => ({ ...p, name: planName(p.name) }))}
      usage={{
        ...usage.data,
        plan: { ...plan, name: plan.name && planName(plan.name) },
        subscription: subscription && { ...subscription, waiting_plan: waiting && { ...waiting, name: planName(waiting.name) } },
      }}
      rates={rates.data.rates}
      canManage={me.data.role === "owner"}
    />
  );
}
