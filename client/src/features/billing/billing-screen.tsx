"use client";

import { ArrowUpRight, CreditCard, Download, Mail, Plus, RefreshCw, Sparkles } from "lucide-react";
import { useState } from "react";
import { FormMessage } from "@/components/app/page";
import { AutoGrid, SectionCard, StatCard } from "@/components/app/surface";
import { BudgetIcon, CheckIcon, ConnectionIcon, HangerIcon, LockIcon, SparkleIcon, WarningIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { billing, rates } from "@/features/preview/sample";
import { formatDay } from "@/features/shared/format";
import { cn } from "@/lib/utils";

export type BillingState = "active" | "pending" | "empty" | "readonly";

function Meter({ label, used, total, hint, icon: Icon }: { label: string; used: number; total: number; hint?: string; icon: typeof BudgetIcon }) {
  const pct = Math.min(100, Math.round((used / total) * 100));
  const tone = pct >= 90 ? "bg-danger" : "bg-foreground";
  return (
    <div className="grid gap-2.5 rounded-2xl border border-border bg-muted/50 p-4">
      <div className="flex items-center gap-2.5">
        <span className="grid size-8 place-items-center rounded-lg border border-border bg-card" aria-hidden="true">
          <Icon className="size-4" />
        </span>
        <span className="flex-1 text-sm font-bold">{label}</span>
        <span className="text-sm tabular-nums">
          <strong className="text-base font-extrabold">{used}</strong> <span className="text-muted-foreground">of {total}</span>
        </span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-card ring-1 ring-border" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={used}>
        <div className={cn("h-full rounded-full transition-[width]", tone)} style={{ width: `${pct}%` }} />
      </div>
      <div className="flex justify-between gap-2 text-xs text-muted-foreground">
        <span>{hint}</span>
        <span className="font-semibold tabular-nums">{pct}% used</span>
      </div>
    </div>
  );
}

type Plan = {
  id: string;
  name: string;
  blurb: string;
  price: string;
  priceNote: string;
  credits: string;
  slots: string;
  accounts: string;
  featured?: boolean;
  custom?: boolean;
  features: string[];
};

const [starter, growth] = billing.plans;
const plans: Plan[] = [
  {
    id: starter.id,
    name: starter.name,
    blurb: "A focused start for one brand testing paid Facebook ads.",
    price: "Test price",
    priceNote: "monthly · Paddle sandbox",
    credits: `${starter.credits}`,
    slots: `${starter.slots}`,
    accounts: `${starter.accounts}`,
    features: ["Campaign plans with approvals", "Fashion models, fittings and visuals", "Facebook Feed publishing", "Results, replacements and budget proposals"],
  },
  {
    id: growth.id,
    name: growth.name,
    blurb: "Room for a steady calendar of campaigns across several Pages.",
    price: "Test price",
    priceNote: "monthly · Paddle sandbox",
    credits: `${growth.credits}`,
    slots: `${growth.slots}`,
    accounts: `${growth.accounts}`,
    featured: true,
    features: ["Everything in Starter", `${growth.credits / starter.credits}× the monthly credits`, `${growth.slots} campaigns running at once`, `Up to ${growth.accounts} Meta ad accounts`],
  },
  {
    id: "scale",
    name: "Scale",
    blurb: "For fashion groups running many labels and ad accounts.",
    price: "Custom",
    priceNote: "agreed with you · not yet in the catalog",
    credits: "Custom",
    slots: "Custom",
    accounts: "Custom",
    custom: true,
    features: ["Everything in Growth", "Limits set for your group", "Help setting up each label", "A direct contact for support"],
  },
];

const compare: { label: string; values: (string | boolean)[] }[] = [
  { label: "Credits each month", values: [plans[0].credits, plans[1].credits, "Custom"] },
  { label: "Campaign slots", values: [plans[0].slots, plans[1].slots, "Custom"] },
  { label: "Meta ad accounts", values: [plans[0].accounts, plans[1].accounts, "Custom"] },
  { label: "Credit top-ups that never expire", values: [true, true, true] },
  { label: "Approvals for plan, content, publishing and changes", values: [true, true, true] },
  { label: "Replacement ads and budget proposals", values: [true, true, true] },
  { label: "Team roles", values: [true, true, true] },
  { label: "Setup help for each label", values: [false, false, true] },
];

/** Plan, allowance and Paddle sandbox checkout (UI contract 13, 15; FR-128–138, D23). Preview only. */
export function BillingScreen({ initial, canManage }: { initial: BillingState; canManage: boolean }) {
  const [state, setState] = useState<BillingState>(initial);
  const [tab, setTab] = useState("manage");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const used = state === "empty" ? billing.credits.monthly : billing.credits.used;
  const topUps = state === "empty" ? 0 : billing.credits.topUps;
  const left = billing.credits.monthly - used + topUps;

  function checkout(what: string) {
    setBusy(what);
    window.setTimeout(() => {
      setBusy(null);
      setState("pending");
      setTab("manage");
      window.setTimeout(() => setState("active"), 3000);
    }, 700);
  }

  return (
    <div className="grid gap-6 [&>*]:min-w-0">
      <p className="flex flex-wrap items-center gap-3 rounded-2xl border border-sun-deep/30 bg-sun-soft px-5 py-3 text-sm">
        <span className="rounded-full bg-foreground px-2.5 py-0.5 text-[0.6875rem] font-bold tracking-wide text-background">SANDBOX TEST</span>
        Payments use Paddle&apos;s test mode. No real money is charged.
      </p>

      <div aria-live="polite" className="empty:hidden">
        {state === "pending" && (
          <FormMessage tone="info">
            Payment received by Paddle. Waiting for its confirmation to reach AdAura. This usually takes a few seconds; your allowance updates by itself.
          </FormMessage>
        )}
        {state === "readonly" && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-danger/25 bg-danger-soft px-5 py-4 text-sm text-danger">
            <WarningIcon className="size-5 shrink-0" />
            <p className="min-w-[14rem] flex-1">
              <strong className="font-bold">Your renewal payment failed on 24 Nov.</strong> The workspace is read-only: you can view everything and pause
              live ads, but not generate, approve or publish.
            </p>
            {canManage && (
              <Button size="sm" onClick={() => setState("active")}>
                <CreditCard />
                Update payment method
              </Button>
            )}
          </div>
        )}
        {state === "empty" && (
          <FormMessage tone="error">
            No credits left this month. Generating is paused until {formatDay(billing.plan.renews)} or a top-up. Approving and publishing still work.
          </FormMessage>
        )}
        {note && <FormMessage tone="info">{note}</FormMessage>}
      </div>

      <Tabs value={tab} onValueChange={setTab} className="gap-6">
        <TabsList aria-label="Billing sections">
          <TabsTrigger value="manage">
            <CreditCard /> Manage billing
          </TabsTrigger>
          <TabsTrigger value="plans">
            <Sparkles /> Explore plans
          </TabsTrigger>
        </TabsList>

        <TabsContent value="manage" className="grid gap-6 [&>*]:min-w-0">
          <AutoGrid min="13rem" fit as="ul" aria-label="Billing summary">
            <li>
              <StatCard
                icon={BudgetIcon}
                tone="sun"
                label="Current plan"
                value={billing.plan.name}
                hint={state === "readonly" ? "Payment failed" : `Renews ${formatDay(billing.plan.renews)}`}
              />
            </li>
            <li>
              <StatCard icon={SparkleIcon} tone="creative" label="Credits left" value={left} hint={`${topUps} from top-ups`} />
            </li>
            <li>
              <StatCard icon={HangerIcon} tone="brief" label="Campaign slots free" value={billing.slots.total - billing.slots.used} hint={`of ${billing.slots.total}`} />
            </li>
            <li>
              <StatCard icon={ConnectionIcon} tone="live" label="Ad accounts free" value={billing.accounts.total - billing.accounts.used} hint={`of ${billing.accounts.total}`} />
            </li>
          </AutoGrid>

          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
            <SectionCard
              icon={SparkleIcon}
              tone="creative"
              title="This month's allowance"
              titleId="allowance-title"
              description={`${left} credits left. Monthly credits are spent first, then top-ups, which never expire.`}
              footer={
                canManage && state !== "readonly" ? (
                  <>
                    <span className="text-xs text-muted-foreground">{billing.topUp.id} · opens Paddle checkout</span>
                    <Button className="ml-auto" onClick={() => checkout("topup")} loading={busy === "topup"} loadingText="Opening checkout…" disabled={state === "pending"}>
                      <Plus />
                      Buy {billing.topUp.credits} credits
                    </Button>
                  </>
                ) : undefined
              }
            >
              <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr))]">
                <Meter icon={SparkleIcon} label="Monthly credits used" used={used} total={billing.credits.monthly} hint={`Resets ${formatDay(billing.plan.renews)}`} />
                <Meter icon={HangerIcon} label="Campaign slots" used={billing.slots.used} total={billing.slots.total} hint="Active, from brief to live" />
                <Meter icon={ConnectionIcon} label="Ad accounts" used={billing.accounts.used} total={billing.accounts.total} hint="Connected to Meta" />
                <div className="grid content-between gap-2 rounded-2xl border border-border bg-muted/50 p-4">
                  <span className="text-sm font-bold">Top-up credits</span>
                  <span className="text-3xl font-extrabold tabular-nums">{topUps}</span>
                  <span className="text-xs text-muted-foreground">Never expire · used after monthly credits</span>
                </div>
              </div>
            </SectionCard>

            <SectionCard
              icon={BudgetIcon}
              tone="sun"
              title="Your plan"
              titleId="plan-title"
              action={<Badge variant={state === "readonly" ? "danger" : "success"}>{state === "readonly" ? "Payment failed" : "Active"}</Badge>}
              variant="panel"
            >
              <div className="grid gap-4">
                <div>
                  <p className="text-4xl font-extrabold tracking-tight">{billing.plan.name}</p>
                  <p className="font-mono text-xs text-panel-muted">{billing.plan.id}</p>
                </div>
                <dl className="grid grid-cols-2 gap-2.5 text-sm">
                  <div className="rounded-xl bg-white/8 px-3.5 py-3">
                    <dt className="text-xs font-semibold text-panel-muted">{state === "readonly" ? "Was due" : "Renews"}</dt>
                    <dd className="font-bold">{state === "readonly" ? "24 Nov 2026" : formatDay(billing.plan.renews)}</dd>
                  </div>
                  <div className="rounded-xl bg-white/8 px-3.5 py-3">
                    <dt className="text-xs font-semibold text-panel-muted">Payments by</dt>
                    <dd className="font-bold">Paddle (sandbox)</dd>
                  </div>
                  <div className="col-span-2 flex items-center gap-3 rounded-xl bg-white/8 px-3.5 py-3">
                    <CreditCard className="size-5 shrink-0" aria-hidden="true" />
                    <div className="grid">
                      <dt className="text-xs font-semibold text-panel-muted">Payment method</dt>
                      <dd className="font-bold">Managed in the Paddle portal</dd>
                    </div>
                  </div>
                </dl>
                {canManage && (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="inverse" onClick={() => setTab("plans")}>
                      <Sparkles />
                      Change plan
                    </Button>
                    <Button variant="panel-outline" onClick={() => setNote("This opens Paddle's billing portal for invoices and the payment method. Not connected in this preview.")}>
                      <ArrowUpRight />
                      Open billing portal
                    </Button>
                  </div>
                )}
              </div>
            </SectionCard>
          </div>

          <div className="grid items-start gap-6 [grid-template-columns:repeat(auto-fit,minmax(min(100%,24rem),1fr))]">
            <SectionCard
              icon={SparkleIcon}
              tone="neutral"
              title="What costs credits"
              titleId="rates-title"
              description="Credits are held when a job starts and charged only when it succeeds."
              flush
              footer={
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <LockIcon className="size-4 shrink-0" />
                  Approving, editing by hand, publishing and reading results are free. Failed generations are never charged.
                </p>
              }
            >
              <Table>
                <caption className="sr-only">Credit cost of each action</caption>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Action</TableHead>
                    <TableHead className="text-right">Credits</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(
                    [
                      ["Campaign plan", rates.plan],
                      ["Fashion model", rates.model],
                      ["Product fitting", rates.fitting],
                      ["Each visual in a set", rates.visual],
                      ["Change a visual with an instruction", rates.instruction],
                      ["Rewrite a text", rates.rewrite],
                      ["Replacement for a declining ad", rates.replacement],
                    ] as const
                  ).map(([label, n]) => (
                    <TableRow key={label}>
                      <TableCell className="font-semibold">{label}</TableCell>
                      <TableCell className="text-right">
                        <span className="inline-flex min-w-9 justify-center rounded-full bg-stage-creative px-2.5 py-0.5 text-xs font-extrabold text-stage-creative-ink tabular-nums">
                          {n}
                        </span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </SectionCard>

            <SectionCard icon={BudgetIcon} tone="neutral" title="Payment history" titleId="history-title" description="Receipts are issued by Paddle." flush>
              <Table>
                <caption className="sr-only">Payment history</caption>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Date</TableHead>
                    <TableHead>Item</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">
                      <span className="sr-only">Receipt</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {billing.invoices.map((i) => (
                    <TableRow key={i.date + i.what}>
                      <TableCell className="text-muted-foreground tabular-nums">{formatDay(i.date)}</TableCell>
                      <TableCell className="font-semibold">{i.what}</TableCell>
                      <TableCell>
                        <Badge variant="success">{i.status}</Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Receipt for ${i.what}, ${formatDay(i.date)}`}
                          onClick={() => setNote("Receipts download from Paddle. Not connected in this preview.")}
                        >
                          <Download />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </SectionCard>
          </div>
        </TabsContent>

        <TabsContent value="plans" className="grid gap-8 [&>*]:min-w-0">
          <div className="grid justify-items-center gap-2 pt-2 text-center">
            <h2 className="text-3xl font-extrabold tracking-tight">Plans that grow with your label</h2>
            <p className="max-w-xl text-sm text-muted-foreground">
              Every plan publishes to Facebook Feed with a human approval at each step. A change takes effect after Paddle confirms; your credits so far are kept.
            </p>
          </div>

          <ul className="grid items-stretch gap-5 pt-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr))]" aria-label="Plans">
            {plans.map((p) => {
              const current = p.id === billing.plan.id;
              const muted = p.featured ? "text-panel-muted" : "text-muted-foreground";
              return (
                <li
                  key={p.id}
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
                    {current ? (
                      <Button variant={p.featured ? "panel-outline" : "outline"} className="w-full" disabled>
                        <CheckIcon />
                        Your current plan
                      </Button>
                    ) : p.custom ? (
                      <Button variant="outline" className="w-full" onClick={() => setNote("Scale is a preview. Plans beyond Growth are agreed directly; this would open a contact form.")}>
                        <Mail />
                        Talk to us
                      </Button>
                    ) : canManage && state !== "readonly" ? (
                      <Button variant={p.featured ? "default" : "outline"} className="w-full" onClick={() => checkout(p.id)} loading={busy === p.id} loadingText="Opening checkout…">
                        <RefreshCw />
                        Switch to {p.name}
                      </Button>
                    ) : (
                      <Button variant="outline" className="w-full" disabled>
                        <LockIcon />
                        {canManage ? "Fix payment first" : "Owner only"}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>

          <SectionCard
            icon={BudgetIcon}
            tone="neutral"
            title="Compare plans"
            titleId="compare-title"
            description="What changes between plans. Scale is a preview and not yet in the billing catalog."
            flush
          >
            <Table className="min-w-[40rem]">
              <caption className="sr-only">Plan comparison</caption>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-2/5">Feature</TableHead>
                  {plans.map((p) => (
                    <TableHead key={p.id} className={cn("text-center", p.featured && "bg-sun-soft text-foreground")}>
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
                      <TableCell key={plans[i].id} className={cn("text-center", plans[i].featured && "bg-sun-soft/50")}>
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
        </TabsContent>
      </Tabs>
    </div>
  );
}
