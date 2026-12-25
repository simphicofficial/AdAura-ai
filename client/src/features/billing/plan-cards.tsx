"use client";

import { ArrowUpRight, Mail, RefreshCw } from "lucide-react";
import { SectionCard } from "@/components/app/surface";
import { BudgetIcon, CheckIcon, LockIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDay } from "@/features/shared/format";
import { cn } from "@/lib/utils";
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
  const currentRank = shown.find((c) => c.code === currentCode)?.rank ?? 0;
  const compare: { label: string; values: (string | boolean)[] }[] = [
    { label: "Credits each month", values: shown.map((c) => c.credits) },
    { label: "Campaign slots", values: shown.map((c) => c.slots) },
    { label: "Meta ad accounts", values: shown.map((c) => c.accounts) },
    { label: "Credit top-ups that never expire", values: shown.map(() => true) },
    { label: "Approvals for plan, content, publishing and changes", values: shown.map(() => true) },
    { label: "Team roles", values: shown.map(() => true) },
    { label: "Setup help for each label", values: shown.map((c) => Boolean(c.custom)) },
  ];

  return (
    <>
      <div className="grid justify-items-center gap-2 pt-2 text-center">
        <h2 className="text-3xl font-extrabold tracking-tight">Plans that grow with your label</h2>
        <p className="text-sm text-muted-foreground">Prices are placeholders for testing and will change.</p>
      </div>

      <ul className="grid items-stretch gap-5 pt-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr))]" aria-label="Plans">
        {shown.map((p) => {
          const current = p.code === currentCode;
          const muted = p.featured ? "text-panel-muted" : "text-muted-foreground";
          return (
            <li
              key={p.code}
              aria-label={`${p.name} plan`}
              className={cn(
                "relative flex flex-col gap-5 rounded-3xl border p-6",
                p.featured ? "border-panel-border bg-panel text-panel-foreground shadow-pop" : "border-border bg-card shadow-card",
              )}
            >
              {p.featured && (
                <span className="absolute -top-3 left-6 rounded-full bg-sun px-3 py-1 text-[0.7rem] font-extrabold tracking-wide text-foreground uppercase shadow-card">
                  Most popular
                </span>
              )}
              <div className="grid gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xl font-extrabold">{p.name}</p>
                  {current && <Badge variant="default">Current plan</Badge>}
                  {p.custom && <Badge variant="muted">Preview</Badge>}
                </div>
                <p className={cn("text-sm", muted)}>{p.blurb}</p>
              </div>
              <div>
                <p className="text-4xl font-extrabold tracking-tight">{p.price}</p>
                <p className={cn("text-xs", muted)}>{p.priceNote}</p>
              </div>
              <dl className="grid grid-cols-3 gap-2 text-center">
                {(
                  [
                    ["Credits", p.credits],
                    ["Slots", p.slots],
                    ["Accounts", p.accounts],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k} className={cn("flex flex-col-reverse rounded-xl px-2 py-2.5", p.featured ? "bg-white/8" : "bg-muted")}>
                    <dt className={cn("text-[0.7rem] font-semibold", muted)}>{k}</dt>
                    <dd className="text-lg font-extrabold tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>
              <ul className="grid gap-2 text-sm">
                {p.features.map((f) => (
                  <li key={f} className="flex items-start gap-2.5">
                    <span
                      className={cn("mt-0.5 grid size-[1.125rem] shrink-0 place-items-center rounded-full", p.featured ? "bg-sun text-foreground" : "bg-success-soft text-success")}
                      aria-hidden="true"
                    >
                      <CheckIcon className="size-3" strokeWidth={2.6} />
                    </span>
                    {f}
                  </li>
                ))}
              </ul>
              <div className="mt-auto">
                {current && !(waitingPlan && canManage) ? (
                  <Button variant={p.featured ? "panel-outline" : "outline"} className="w-full" disabled>
                    <CheckIcon />
                    Your current plan
                  </Button>
                ) : p.custom ? (
                  <Button variant="outline" className="w-full" onClick={onContact}>
                    <Mail />
                    Talk to us
                  </Button>
                ) : p.code === waitingPlan?.code ? (
                  <Button variant="outline" className="w-full" disabled>
                    <CheckIcon />
                    {waitingPlan.starts_at ? `Starts ${formatDay(waitingPlan.starts_at)}` : "Starts at your renewal"}
                  </Button>
                ) : !(subscribed ? canManage : canCheckout) ? (
                  <Button variant="outline" className="w-full" disabled>
                    <LockIcon />
                    Owner only
                  </Button>
                ) : subscribed ? (
                  <Button variant={p.featured ? "default" : "outline"} className="w-full" onClick={() => onSwitch(p.code)} loading={busy === p.code} loadingText="Checking…" disabled={busy !== null}>
                    <ArrowUpRight />
                    {current ? "Keep" : p.rank > currentRank ? "Upgrade to" : "Switch to"} {p.name}
                  </Button>
                ) : (
                  <Button
                    variant={p.featured ? "default" : "outline"}
                    className="w-full"
                    onClick={() => onSubscribe(p.code)}
                    loading={busy === p.code}
                    loadingText="Opening checkout…"
                    disabled={busy !== null}
                  >
                    <RefreshCw />
                    Choose {p.name}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <SectionCard icon={BudgetIcon} tone="neutral" title="Compare plans" titleId="compare-title" flush>
        <Table className="min-w-[40rem]">
          <caption className="sr-only">Plan comparison</caption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-2/5">Feature</TableHead>
              {shown.map((p) => (
                <TableHead key={p.code} className={cn("text-center", p.featured && "bg-sun-soft text-foreground")}>
                  {p.name}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {compare.map((row) => (
              <TableRow key={row.label}>
                <TableCell className="font-semibold whitespace-normal">{row.label}</TableCell>
                {row.values.map((v, i) => (
                  <TableCell key={shown[i].code} className={cn("text-center", shown[i].featured && "bg-sun-soft/50")}>
                    {typeof v === "boolean" ? (
                      v ? (
                        <CheckIcon className="mx-auto size-[1.125rem] text-success" strokeWidth={2.4} aria-label="Included" role="img" />
                      ) : (
                        <span className="text-muted-foreground" aria-label="Not included" role="img">
                          —
                        </span>
                      )
                    ) : (
                      <span className="font-bold tabular-nums">{v}</span>
                    )}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </SectionCard>
    </>
  );
}
