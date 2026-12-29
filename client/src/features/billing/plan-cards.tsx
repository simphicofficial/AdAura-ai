"use client";

import { ChooseIcon } from "@/components/icons";
import { customPlan, planWords, PriceCard, RECOMMENDED } from "@/components/app/price-card";
import { formatDay } from "@/features/shared/format";
import type { components } from "@/server/api-schema";

export type CatalogPlan = components["schemas"]["CatalogPlanOut"];

/** Words for the plans AdAura knows; a new catalog version falls back to its numbers. */
const descriptions: Record<string, string> = { sandbox_starter: planWords.starter, sandbox_growth: planWords.growth };

export function price(plan: CatalogPlan): string {
  return money(plan.price_minor, plan.currency);
}

/** An amount in minor units; a catalog row without a price has no amount to show. */
export function money(minor: number | null, currency: string | null): string {
  if (minor == null || !currency) return "Test price";
  return new Intl.NumberFormat("en", { style: "currency", currency }).format(minor / 100);
}

/** The price as a plan card writes it: the currency apart from the amount, cents only where there are some. */
function rate({ price_minor: minor, currency }: CatalogPlan) {
  if (minor == null || !currency) return { amount: "Test price" };
  return { currency, amount: (minor / 100).toLocaleString("en", { minimumFractionDigits: minor % 100 ? 2 : 0 }) };
}

type Props = {
  plans: CatalogPlan[];
  currentCode: string | null;
  /** A smaller plan that starts at the renewal. */
  waitingPlan: { code: string; starts_at: string | null } | null;
  subscribed: boolean;
  /** The Owner, for switching; a first plan also needs Paddle's checkout on this site. */
  canManage: boolean;
  canCheckout: boolean;
  busy: string | null;
  onSubscribe: (code: string) => void;
  onSwitch: (code: string) => void;
  onContact: () => void;
};

/**
 * The catalog on the landing page's price cards, then the custom plan (UI contract 15; FR-128, FR-139, D49, D73).
 * The dark card is the business's own plan, or the recommended one while it has none.
 */
export function PlanCards({ plans, currentCode, waitingPlan, subscribed, canManage, canCheckout, busy, onSubscribe, onSwitch, onContact }: Props) {
  const catalog = plans.filter((p) => p.kind === "subscription").sort((a, b) => (a.tier_rank ?? 0) - (b.tier_rank ?? 0));
  return (
    <div className="price-grid">
      {catalog.map((plan, tier) => {
        const active = currentCode === plan.code;
        const pending = waitingPlan?.code === plan.code;
        const recommended = !currentCode && plan.name === RECOMMENDED;
        const locked = busy !== null || pending || (active && !waitingPlan) || !(subscribed ? canManage : canCheckout);
        let label = canManage ? `Choose ${plan.name}` : "Owner only";
        if (active) label = waitingPlan ? "Cancel change" : "Current plan";
        if (pending) label = waitingPlan.starts_at ? `Starts ${formatDay(waitingPlan.starts_at)}` : "At renewal";
        return (
          <PriceCard
            key={plan.code}
            tier={tier}
            name={plan.name}
            description={descriptions[plan.code] ?? "A monthly plan for your label."}
            badge={active ? "Current" : recommended ? "Recommended" : undefined}
            {...rate(plan)}
            limits={[`${plan.monthly_credits}`, `${plan.campaign_slots ?? "—"}`, `${plan.connected_accounts ?? "—"}`]}
            featured={active || recommended}
          >
            <button type="button" className="btn" disabled={locked} onClick={() => (subscribed ? onSwitch(plan.code) : onSubscribe(plan.code))}>
              {label}
              {!locked && <ChooseIcon size={18} />}
            </button>
          </PriceCard>
        );
      })}
      <PriceCard tier={catalog.length} {...customPlan}>
        <button type="button" className="btn" onClick={onContact}>
          Talk to us
        </button>
      </PriceCard>
    </div>
  );
}
