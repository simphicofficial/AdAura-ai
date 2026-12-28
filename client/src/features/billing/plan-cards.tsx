"use client";

import { ChooseIcon, PlanAccountsIcon, PlanCampaignsIcon, PlanCreditsIcon } from "@/components/icons";
import { formatDay } from "@/features/shared/format";
import type { components } from "@/server/api-schema";

export type CatalogPlan = components["schemas"]["CatalogPlanOut"];

/** Words for the catalog codes AdAura knows; a new catalog version falls back to its numbers. */
const copy: Record<string, { blurb: string; features: string[]; featured?: boolean }> = {
  sandbox_starter: {
    blurb: "A focused start for one brand testing paid Facebook ads.",
    features: ["Campaign plans with approvals", "Fashion models, fittings and visuals", "Facebook Feed publishing", "Results, replacements and budget proposals"],
  },
  sandbox_growth: {
    blurb: "Room for a steady calendar of campaigns across several Pages.",
    features: ["Everything in Starter", "More monthly credits", "More campaigns running at once", "Several Meta ad accounts"],
    featured: true,
  },
};

export function price(plan: CatalogPlan): string {
  return money(plan.price_minor, plan.currency);
}

/** An amount in minor units; a catalog row without a price has no amount to show. */
export function money(minor: number | null, currency: string | null): string {
  if (minor == null || !currency) return "Test price";
  return new Intl.NumberFormat("en", { style: "currency", currency }).format(minor / 100);
}

type Card = {
  code: string;
  name: string;
  blurb: string;
  price: string;
  priceNote: string;
  credits: string;
  slots: string;
  accounts: string;
  features: string[];
  rank: number;
  featured?: boolean;
  custom?: boolean;
};

function cards(plans: CatalogPlan[]): Card[] {
  const subscriptions = plans.filter((p) => p.kind === "subscription").sort((a, b) => (a.tier_rank ?? 0) - (b.tier_rank ?? 0));
  return [
    ...subscriptions.map((p) => ({
      code: p.code,
      name: p.name,
      blurb: copy[p.code]?.blurb ?? "A monthly plan for your label.",
      price: price(p),
      priceNote: "monthly · Paddle sandbox, no real money",
      credits: `${p.monthly_credits}`,
      slots: `${p.campaign_slots ?? "—"}`,
      accounts: `${p.connected_accounts ?? "—"}`,
      features: copy[p.code]?.features ?? ["Everything AdAura does today"],
      rank: p.tier_rank ?? 0,
      featured: copy[p.code]?.featured,
    })),
    {
      code: "scale",
      name: "Scale",
      blurb: "For fashion groups running many labels and ad accounts.",
      price: "Custom",
      priceNote: "agreed with you · not yet in the catalog",
      credits: "Custom",
      slots: "Custom",
      accounts: "Custom",
      rank: Infinity,
      custom: true,
      features: ["Everything in Growth", "Limits set for your group", "Help setting up each label", "A direct contact for support"],
    },
  ];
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

/** The catalog as cards and a comparison (UI contract 15; FR-128, FR-139, D49). */
export function PlanCards({ plans, currentCode, waitingPlan, subscribed, canManage, canCheckout, busy, onSubscribe, onSwitch, onContact }: Props) {
  const shown = cards(plans);
  return <div className="bl-three">
    {shown.map((p,i)=>{
      const active = currentCode === p.code;
      const pending = waitingPlan?.code === p.code;
      const locked = busy!==null || !!pending || (active && !waitingPlan) || !(subscribed?canManage:canCheckout);
      return <article aria-label={p.name+" plan"} key={p.code} className={"settings-plan"+(active?" chosen":"")}>
        <svg viewBox="0 0 230 110" aria-hidden="true">
          {Array.from({length:26},(_,n)=><path key={n} d={`M ${12+n*5} -6 C ${62+i*35} ${103-n*4} ${154+n*2} ${n*4-53} 236 ${24+n*3.1}`}/>)}
        </svg>
        <h3>{p.name} {active && <small>Current</small>}{p.custom && <small>Preview</small>}</h3>
        <p>{p.blurb}</p><div className="bl-number">{p.price} {!p.custom && <span className="text-xs tracking-normal">/ month</span>}</div>
        <button className="bs-btn" disabled={!p.custom && locked} onClick={()=>p.custom?onContact():subscribed?onSwitch(p.code):onSubscribe(p.code)}>
          {p.custom?"Talk to us":pending ? waitingPlan?.starts_at ? "Starts "+formatDay(waitingPlan.starts_at) : "At renewal" :active ? waitingPlan?"Cancel change":"Current plan":!canManage?"Owner only":"Choose "+p.name}
          {!locked && !p.custom && <ChooseIcon size={18}/>}
        </button>
        <ul>{[PlanCreditsIcon,PlanCampaignsIcon,PlanAccountsIcon].map((Icon,n)=><li key={n}><Icon size={18}/>{["Monthly credits","Campaigns","Ad accounts"][n]}<strong>{[p.credits,p.slots,p.accounts][n]}</strong></li>)}</ul>
      </article>;
    })}
  </div>;
}
