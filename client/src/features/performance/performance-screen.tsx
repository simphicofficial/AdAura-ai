"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { FormMessage, SectionTitle } from "@/components/app/page";
import { IconTile } from "@/components/app/sunny";
import { BudgetIcon, ChartIcon, CheckIcon, SparkleIcon, WarningIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { CostTag } from "@/features/preview/preview-notice";
import { budgetProposal, performance as data, rates } from "@/features/preview/sample";
import { cn } from "@/lib/utils";
import { ClicksChart } from "./clicks-chart";

const pkr = (n: number) => `PKR ${n.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;

function Kpis() {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {data.kpis.map((k) => (
        <li key={k.label} className="grid gap-1 rounded-2xl bg-card p-5">
          <span className="text-sm font-semibold text-muted-foreground">{k.label}</span>
          <span className="text-[1.75rem] font-extrabold tabular-nums">{k.money ? pkr(k.value) : k.value.toLocaleString("en-PK")}</span>
          {k.change !== undefined ? (
            <span className={cn("text-xs font-bold", k.change >= 0 ? "text-success" : "text-danger")}>
              {k.change >= 0 ? "▲" : "▼"} {Math.abs(k.change)}% <span className="font-medium text-muted-foreground">vs previous 7 days</span>
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">of PKR 28,000 planned this week</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Derived metrics with their formulas shown, so nobody has to trust an unexplained number (FR-104). */
function Derived() {
  const [imp, , clicks, spend] = data.kpis.map((k) => k.value);
  const rows = [
    { label: "CTR", value: `${((clicks / imp) * 100).toFixed(2)}%`, formula: `clicks ÷ impressions = ${clicks.toLocaleString()} ÷ ${imp.toLocaleString()}` },
    { label: "CPC", value: pkr(+(spend / clicks).toFixed(2)), formula: `spend ÷ clicks = ${spend.toLocaleString()} ÷ ${clicks.toLocaleString()}` },
    { label: "CPM", value: pkr(+((spend / imp) * 1000).toFixed(0)), formula: `spend ÷ impressions × 1,000` },
  ];
  return (
    <ul className="grid gap-3">
      {rows.map((r) => (
        <li key={r.label} className="grid gap-0.5 rounded-xl bg-muted/50 p-3.5">
          <span className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-bold">{r.label}</span>
            <span className="text-lg font-extrabold tabular-nums">{r.value}</span>
          </span>
          <span className="text-xs text-muted-foreground">{r.formula}</span>
        </li>
      ))}
    </ul>
  );
}

/** The scenario estimator: the user's own units, price and margin beside actual spend (FR-108). Not a forecast. */
function Estimator() {
  const [units, setUnits] = useState(24);
  const [price, setPrice] = useState(8500);
  const [margin, setMargin] = useState(35);
  const spend = data.kpis[3].value;
  const revenue = units * price;
  const roas = spend ? revenue / spend : 0;
  const contribution = revenue * (margin / 100) - spend;
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { id: "units", label: "Orders you think came from ads", value: units, set: setUnits },
          { id: "price", label: "Average price (PKR)", value: price, set: setPrice },
          { id: "margin", label: "Margin (%)", value: margin, set: setMargin },
        ].map((f) => (
          <label key={f.id} className="grid gap-1.5 text-sm font-bold">
            {f.label}
            <Input type="number" min={0} value={f.value} onChange={(e) => f.set(Number(e.target.value) || 0)} />
          </label>
        ))}
      </div>
      <dl className="grid gap-3 sm:grid-cols-2" aria-live="polite">
        <div className="rounded-xl bg-muted/50 p-3.5">
          <dt className="text-sm font-bold">Estimated ROAS</dt>
          <dd className="text-2xl font-extrabold tabular-nums">{roas.toFixed(2)}×</dd>
          <dd className="text-xs text-muted-foreground">
            orders × price ÷ actual spend = {revenue.toLocaleString()} ÷ {spend.toLocaleString()}
          </dd>
        </div>
        <div className="rounded-xl bg-muted/50 p-3.5">
          <dt className="text-sm font-bold">Estimated contribution</dt>
          <dd className={cn("text-2xl font-extrabold tabular-nums", contribution < 0 && "text-danger")}>{pkr(Math.round(contribution))}</dd>
          <dd className="text-xs text-muted-foreground">orders × price × margin − actual spend</dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">An estimate from your numbers, not sales tracked by AdAura or Meta. Nothing here is saved.</p>
    </div>
  );
}

/** Decline evidence and the G4 replacement flow (FR-110–114). */
function Refresh({ canEdit }: { canEdit: boolean }) {
  const [stage, setStage] = useState<"evidence" | "generating" | "proposal" | "approved" | "dismissed">("evidence");
  return (
    <Card role="region" aria-labelledby="refresh-title" className="border-2 border-stage-approval">
      <CardHeader className="flex items-start gap-3">
        <IconTile icon={WarningIcon} tone="approval" />
        <div className="min-w-0 flex-1">
          <SectionTitle id="refresh-title">Creative refresh recommended</SectionTitle>
          <p className="text-sm text-muted-foreground">Studio front · Autumn edit · Emerald</p>
        </div>
        <Badge variant="warning">CTR −40.9%</Badge>
      </CardHeader>
      <CardContent className="grid gap-4">
        <dl className="grid grid-cols-3 gap-3 text-sm">
          {[
            ["Previous 7 days CTR", "2.20%"],
            ["Last 7 days CTR", "1.30%"],
            ["Trigger", "−25% with 1,000+ impressions"],
          ].map(([k, v]) => (
            <div key={k} className="rounded-xl bg-muted/50 p-3">
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="font-bold">{v}</dd>
            </div>
          ))}
        </dl>
        <div aria-live="polite" className="empty:hidden">
          {stage === "generating" && <FormMessage tone="info">Making a replacement from the approved inputs… the live ad keeps running.</FormMessage>}
          {stage === "approved" && <FormMessage tone="success">Replacement approved (G4). AdAura swaps the image in Meta and keeps the old ad’s history.</FormMessage>}
          {stage === "dismissed" && <FormMessage tone="info">Dismissed. AdAura will flag this ad again only if it declines further.</FormMessage>}
        </div>
        {stage === "proposal" && (
          <div className="grid gap-4 rounded-2xl bg-muted/50 p-4 sm:grid-cols-2">
            {[
              { label: "Live now", src: "/sample/studio.webp" },
              { label: "Proposed replacement", src: "/sample/editorial.webp" },
            ].map((c) => (
              <figure key={c.label} className="grid gap-2">
                <div className="relative aspect-[4/5] overflow-hidden rounded-xl">
                  <Image src={c.src} alt={c.label} fill sizes="240px" className="object-cover" />
                </div>
                <figcaption className="text-sm font-bold">{c.label}</figcaption>
              </figure>
            ))}
            <p className="text-sm sm:col-span-2">Same text, same budget, same audience. Only the image changes. Approving replaces the live ad’s image in Meta.</p>
          </div>
        )}
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            {stage === "evidence" && (
              <>
                <Button
                  onClick={() => {
                    setStage("generating");
                    window.setTimeout(() => setStage("proposal"), 2000);
                  }}
                >
                  <SparkleIcon />
                  Generate replacement
                </Button>
                <CostTag credits={rates.replacement} />
                <Button variant="ghost" onClick={() => setStage("dismissed")}>
                  Dismiss
                </Button>
              </>
            )}
            {stage === "proposal" && (
              <>
                <Button onClick={() => setStage("approved")}>
                  <CheckIcon strokeWidth={2.4} />
                  Approve replacement
                </Button>
                <Button variant="outline" onClick={() => setStage("dismissed")}>
                  Keep the live ad
                </Button>
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** A G5 budget proposal comparing eligible campaigns in one ad account (FR-115–120). */
function BudgetProposal({ canEdit }: { canEdit: boolean }) {
  const [decision, setDecision] = useState<"open" | "approved" | "rejected">("open");
  const before = budgetProposal.rows.reduce((s, r) => s + r.current, 0);
  const after = budgetProposal.rows.reduce((s, r) => s + r.proposed, 0);
  return (
    <Card role="region" aria-labelledby="budget-title">
      <CardHeader className="flex items-start gap-3">
        <IconTile icon={BudgetIcon} tone="sun" />
        <div className="min-w-0 flex-1">
          <SectionTitle id="budget-title">Budget proposal</SectionTitle>
          <p className="text-sm text-muted-foreground">Zariya Fashion · Main. Total daily budget stays {pkr(before)}. Expires 13 Dec 2026.</p>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Proposed daily budgets</caption>
            <thead className="text-xs text-muted-foreground uppercase">
              <tr>
                <th className="py-2 font-bold">Campaign</th>
                <th className="py-2 text-right font-bold">CPC, 7 days</th>
                <th className="py-2 text-right font-bold">Daily now</th>
                <th className="py-2 text-right font-bold">Proposed</th>
              </tr>
            </thead>
            <tbody>
              {budgetProposal.rows.map((r) => (
                <tr key={r.campaign} className="border-t">
                  <td className="py-2.5 font-semibold">{r.campaign}</td>
                  <td className="py-2.5 text-right tabular-nums">{pkr(r.cpc)}</td>
                  <td className="py-2.5 text-right tabular-nums">{pkr(r.current)}</td>
                  <td className={cn("py-2.5 text-right font-bold tabular-nums", r.proposed > r.current ? "text-success" : "text-danger")}>
                    {pkr(r.proposed)} ({r.proposed > r.current ? "+" : "−"}
                    {pkr(Math.abs(r.proposed - r.current))})
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          Why: Autumn edit gets clicks at 42% lower cost. Totals before and after are equal ({pkr(before)} → {pkr(after)}). Advice from reported metrics, not a promise of results.
        </p>
        <div aria-live="polite" className="empty:hidden">
          {decision === "approved" && <FormMessage tone="success">Approved (G5). AdAura applies both budgets in Meta and confirms each one.</FormMessage>}
          {decision === "rejected" && <FormMessage tone="info">Rejected. Budgets stay as they are.</FormMessage>}
        </div>
        {canEdit && decision === "open" && (
          <div className="flex gap-2">
            <Button onClick={() => setDecision("approved")}>Approve budgets</Button>
            <Button variant="outline" onClick={() => setDecision("rejected")}>
              Reject
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Performance and optimization (UI contract 12; FR-101–120). Preview only. */
export function PerformanceScreen({ state, canEdit }: { state: "data" | "empty" | "stale"; canEdit: boolean }) {
  if (state === "empty") {
    return (
      <section className="grid place-items-center gap-4 rounded-[1.75rem] bg-card px-6 py-16 text-center">
        <IconTile icon={ChartIcon} tone="live" className="size-14 rounded-2xl" />
        <h2 className="text-xl font-extrabold">No results yet</h2>
        <p className="max-w-md text-sm text-muted-foreground">Results appear here after a campaign is live on Facebook Feed and Meta reports its first day.</p>
        <Button asChild>
          <Link href="/desk">Go to the Campaign desk</Link>
        </Button>
      </section>
    );
  }
  return (
    <div className="grid gap-6 [&>*]:min-w-0">
      {state === "stale" && (
        <FormMessage tone="error">
          Meta has not answered since 9 Dec 2026, 22:10. These numbers may be out of date. AdAura retries automatically; reconnecting the account can help.
        </FormMessage>
      )}
      <Kpis />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Card role="region" aria-labelledby="trend-title">
          <CardHeader>
            <SectionTitle id="trend-title">Daily link clicks</SectionTitle>
          </CardHeader>
          <CardContent>
            <ClicksChart data={data.daily} />
          </CardContent>
        </Card>
        <Card role="region" aria-labelledby="derived-title">
          <CardHeader>
            <SectionTitle id="derived-title">How the rates are worked out</SectionTitle>
          </CardHeader>
          <CardContent>
            <Derived />
          </CardContent>
        </Card>
      </div>

      <Card role="region" aria-labelledby="creatives-title">
        <CardHeader>
          <SectionTitle id="creatives-title">Ads</SectionTitle>
        </CardHeader>
        <CardContent className="relative overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <caption className="sr-only">Results by ad</caption>
            <thead className="text-xs text-muted-foreground uppercase">
              <tr>
                <th className="py-2 font-bold">Ad</th>
                <th className="py-2 font-bold">Campaign</th>
                <th className="py-2 text-right font-bold">CTR</th>
                <th className="py-2 text-right font-bold">CPC</th>
                <th className="py-2 text-right font-bold">Signal</th>
              </tr>
            </thead>
            <tbody>
              {data.creatives.map((c) => (
                <tr key={c.name} className="border-t">
                  <td className="py-2.5">
                    <span className="flex items-center gap-3">
                      <span className="relative size-11 shrink-0 overflow-hidden rounded-lg">
                        <Image src={c.src} alt="" fill sizes="44px" className="object-cover" />
                      </span>
                      <span className="font-semibold">{c.name}</span>
                    </span>
                  </td>
                  <td className="py-2.5 text-muted-foreground">{c.campaign}</td>
                  <td className="py-2.5 text-right tabular-nums">{c.ctr === null ? "No data yet" : `${c.ctr}%`}</td>
                  <td className="py-2.5 text-right tabular-nums">{c.cpc === null ? "—" : pkr(c.cpc)}</td>
                  <td className="py-2.5 text-right">
                    <Badge variant={c.signal === "strong" ? "success" : c.signal === "decline" ? "warning" : "muted"}>
                      {c.signal === "strong" ? "Strong" : c.signal === "decline" ? "Declining" : "Too new"}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Refresh canEdit={canEdit} />
        <BudgetProposal canEdit={canEdit} />
      </div>

      <Card role="region" aria-labelledby="estimate-title">
        <CardHeader>
          <SectionTitle id="estimate-title">What did it earn? A scenario estimate</SectionTitle>
          <p className="text-sm text-muted-foreground">AdAura doesn’t see your sales. Enter your own numbers to compare with actual spend.</p>
        </CardHeader>
        <CardContent>
          <Estimator />
        </CardContent>
      </Card>

      <Card role="region" aria-labelledby="digest-title">
        <CardHeader>
          <SectionTitle id="digest-title">Weekly digest · 4–10 Dec</SectionTitle>
        </CardHeader>
        <CardContent>
          <ul className="grid list-disc gap-1.5 pl-5 text-sm">
            <li>Reach grew 9.1% while spend stayed on plan.</li>
            <li>Lifestyle courtyard is your strongest ad at 2.85% CTR.</li>
            <li>Studio front lost 40.9% of its CTR. A refresh is suggested above.</li>
            <li>One budget proposal is waiting for approval.</li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
