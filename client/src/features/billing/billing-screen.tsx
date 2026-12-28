"use client";

import { ArrowUpRight, CreditCard, Plus, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FormMessage } from "@/components/app/page";
import { SectionCard, StatCard } from "@/components/app/surface";
import { BudgetIcon, ConnectionIcon, HangerIcon, LockIcon, SparkleIcon, WarningIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { changePlan, openPortal, previewPlanChange, startCheckout } from "@/features/billing/actions";
import { ChangePlanDialog, type PlanChange } from "@/features/billing/change-plan-dialog";
import { checkoutConfigured, openCheckout } from "@/features/billing/paddle";
import { type CatalogPlan, PlanCards, price } from "@/features/billing/plan-cards";
import { formatDay } from "@/features/shared/format";
import { cn } from "@/lib/utils";
import type { components } from "@/server/api-schema";

export type BillingUsage = components["schemas"]["BillingUsageOut"];
export type CreditRate = components["schemas"]["RateOut"];

/** The paid actions a member sees priced, in this order. Prices come from the API's rates. */
const PRICED_ACTIONS: readonly (readonly [operation: string, label: string])[] = [
  ["plan.generate", "Campaign plan"],
  ["model.generate", "Fashion model"],
  ["fitting.generate", "Product fitting"],
  ["creative.visual", "Each visual in a set"],
  ["creative.item_regenerate", "Regenerate a visual"],
  ["creative.item_edit", "Change a visual with an instruction"],
  ["creative.copy_regenerate", "Rewrite a text"],
  ["replacement.generate", "Replacement for a declining ad"],
];

/** How long the screen waits for Paddle's webhook before saying so (D52). */
const CONFIRM_MS = 60_000;
const POLL_MS = 3_000;

function Meter({ label, used, total, hint, icon: Icon }: { label: string; used: number; total: number; hint?: string; icon: typeof BudgetIcon }) {
  const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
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

const reachedWords = { campaign_slots: "every campaign slot", connected_accounts: "every ad account", credits: "all your credits" } as const;

/** What changes when Paddle's webhook has been applied: a plan, the credits or the status. */
function fingerprint(usage: BillingUsage): string {
  return [usage.plan.code, usage.monthly_credits + usage.top_up_credits, usage.subscription?.status ?? "none", usage.subscription?.waiting_plan?.code ?? ""].join("|");
}

type Props = { plans: CatalogPlan[]; usage: BillingUsage; rates: CreditRate[]; canManage: boolean };

/**
 * Plan, allowance, Paddle sandbox checkout and plan changes (UI contract 13, 15; FR-128 to FR-140,
 * D52). A finished checkout or plan change grants nothing by itself: the screen waits until the API shows the change
 * that only a verified webhook can make.
 */
export function BillingScreen({ plans, usage, rates, canManage }: Props) {
  const router = useRouter();
  const [tab, setTab] = useState(usage.plan.code ? "manage" : "plans");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<{ baseline: string; started: number; paid: boolean } | null>(null);
  const [change, setChange] = useState<PlanChange | null>(null);
  const [refusal, setRefusal] = useState<{ code: string; message: string } | null>(null);
  const [now, setNow] = useState(0);

  const current = plans.find((p) => p.code === usage.plan.code);
  const subscription = usage.subscription;
  const subscribed = Boolean(subscription && subscription.status !== "canceled");
  const readOnly = usage.plan.write_mode === "read_only";
  const waitingPlan = subscription?.waiting_plan ?? null;
  const allowance = usage.monthly_credits_granted;
  const used = Math.max(0, allowance - usage.monthly_credits);
  const left = usage.monthly_credits + usage.top_up_credits;
  const topUps = plans.filter((p) => p.kind === "top_up");
  const confirmed = waiting !== null && fingerprint(usage) !== waiting.baseline;
  const expired = waiting !== null && !confirmed && now - waiting.started > CONFIRM_MS;
  const renews = subscription?.next_billed_at ?? subscription?.current_period_end ?? null;
  // A scheduled cancel means no renewal: the plan, and its unused monthly credits, end on that date.
  const ends = subscription?.scheduled_change === "cancel" ? subscription.scheduled_change_at : null;
  const nextDate = ends ?? renews;

  useEffect(() => {
    if (!waiting || confirmed || expired) return;
    const id = window.setInterval(() => {
      setNow(Date.now());
      router.refresh();
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [waiting, confirmed, expired, router]);

  function waitFor(baseline: string, paid: boolean) {
    const started = Date.now();
    setNow(started);
    setWaiting({ baseline, started, paid });
    setTab("manage");
  }

  async function chooseSwitch(code: string) {
    setBusy(code);
    setProblem(null);
    setNote(null);
    setRefusal(null);
    const answer = await previewPlanChange(code);
    setBusy(null);
    if (answer.status === "preview") setChange(answer.change);
    else setProblem(answer.message);
  }

  async function confirmSwitch(chosen: PlanChange) {
    setBusy("switch");
    setRefusal(null);
    const baseline = fingerprint(usage);
    const answer = await changePlan(chosen.plan_code, chosen.kind, crypto.randomUUID());
    setBusy(null);
    if (answer.status === "error") {
      setRefusal(answer);
      return;
    }
    setChange(null);
    waitFor(baseline, chosen.due_now_minor > 0);
  }

  async function buy(kind: "subscription" | "top_up", code: string) {
    setBusy(code);
    setProblem(null);
    setNote(null);
    const baseline = fingerprint(usage);
    const handoff = await startCheckout(kind, code, crypto.randomUUID());
    if (handoff.status !== "checkout") {
      setBusy(null);
      setProblem(handoff.status === "error" ? handoff.message : "Checkout could not be opened.");
      return;
    }
    try {
      await openCheckout(handoff.transactionId, (completed) => {
        if (!completed) return;
        waitFor(baseline, true);
      });
    } catch {
      setProblem("Paddle's checkout could not load. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  async function portal() {
    setBusy("portal");
    setProblem(null);
    const handoff = await openPortal();
    if (handoff.status === "portal") {
      window.location.assign(handoff.url);
      return;
    }
    setBusy(null);
    setProblem(handoff.status === "error" ? handoff.message : "The billing portal could not be opened.");
  }

  const canBuy = canManage && checkoutConfigured;

  return (
    <div className="grid gap-6 [&>*]:min-w-0">
      <p className="flex flex-wrap items-center gap-3 rounded-2xl bg-sun-soft px-5 py-3 text-sm">
        <span className="rounded-full bg-foreground px-2.5 py-0.5 text-[0.6875rem] font-bold tracking-wide text-background">SANDBOX TEST</span>
        Payments use Paddle&apos;s test mode with test cards. No real money is charged.
      </p>

      <div aria-live="polite" className="grid gap-3 empty:hidden">
        {waiting && !confirmed && !expired && (
          <FormMessage tone="info">{waiting.paid ? "Payment received by Paddle." : "Change sent to Paddle."} Waiting for its confirmation to reach AdAura; this usually takes a few seconds.</FormMessage>
        )}
        {waiting && confirmed && <FormMessage tone="success">{waiting.paid ? "Payment confirmed." : "Change confirmed."} Your plan and credits are up to date.</FormMessage>}
        {expired && (
          <FormMessage tone="info">
            Paddle has not confirmed the {waiting?.paid ? "payment" : "change"} yet. Nothing is lost: AdAura applies it as soon as the confirmation arrives, at the latest within a day. Reload this page later.
          </FormMessage>
        )}
        {readOnly && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-danger/25 bg-danger-soft px-5 py-4 text-sm text-danger">
            <WarningIcon className="size-5 shrink-0" />
            <p className="min-w-[14rem] flex-1">
              <strong className="font-bold">
                {subscription?.status === "paused" ? "Your plan is paused." : "Your renewal payment failed"}
                {subscription?.renewal_failed_at ? ` on ${formatDay(subscription.renewal_failed_at)}.` : subscription?.status === "paused" ? "" : "."}
              </strong>{" "}
              The workspace is read-only: you can view everything and pause live ads, but not generate, approve or publish.
            </p>
            {canManage && (
              <Button size="sm" onClick={portal} loading={busy === "portal"} loadingText="Opening portal…">
                <CreditCard />
                Update payment method
              </Button>
            )}
          </div>
        )}
        {waitingPlan && (
          <FormMessage tone="info">
            <span className="flex flex-wrap items-center gap-3">
              {usage.plan.name} until {waitingPlan.starts_at ? formatDay(waitingPlan.starts_at) : "your renewal"}, then {waitingPlan.name}.
              {canManage && usage.plan.code && (
                <Button size="sm" variant="outline" onClick={() => chooseSwitch(usage.plan.code!)} loading={busy === usage.plan.code} loadingText="Checking…" disabled={busy !== null}>
                  Keep {usage.plan.name}
                </Button>
              )}
            </span>
          </FormMessage>
        )}
        {current && left <= 0 && !readOnly && (
          <FormMessage tone="error">
            No credits left. Generating is paused until {ends ? "you buy a top-up" : `${renews ? formatDay(renews) : "your plan renews"} or a top-up`}. Approving and publishing still work.
          </FormMessage>
        )}
        {usage.upgrade.kind !== "none" && usage.upgrade.reached.length > 0 && (
          <FormMessage tone="info">
            You have used {usage.upgrade.reached.map((r) => reachedWords[r]).join(" and ")}.{" "}
            {usage.upgrade.kind === "next"
              ? `${plans.find((p) => p.code === usage.upgrade.plan_code)?.name ?? "A larger plan"} gives you more room.`
              : "You are on the largest plan; a top-up adds credits, and Scale is agreed with us directly."}
          </FormMessage>
        )}
        {!usage.plan.code && <FormMessage tone="info">This business has no plan yet. Choose one to start creating campaigns.</FormMessage>}
        {usage.plan.source === "test_override" && (
          <FormMessage tone="info">This business has a test plan set by AdAura. It stays in place until it ends, even if you subscribe.</FormMessage>
        )}
        {canManage && !checkoutConfigured && <FormMessage tone="info">Paddle checkout is not configured for this site yet.</FormMessage>}
        {problem && <FormMessage tone="error">{problem}</FormMessage>}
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
          <ul className="grid grid-cols-1 gap-4 min-[520px]:grid-cols-2 xl:grid-cols-4 *:min-w-0" aria-label="Billing summary">
            <li>
              <StatCard
                icon={BudgetIcon}
                tone="sun"
                label="Current plan"
                value={usage.plan.name ?? "No plan"}
                hint={readOnly ? "Read-only" : ends ? `Ends ${formatDay(ends)}` : renews ? `Renews ${formatDay(renews)}` : usage.plan.source === "test_override" ? "Test plan" : "Choose a plan"}
              />
            </li>
            <li>
              <StatCard icon={SparkleIcon} tone="creative" label="Credits left" value={left} hint={`${usage.top_up_credits} from top-ups`} />
            </li>
            <li>
              <StatCard icon={HangerIcon} tone="brief" label="Campaign slots free" value={Math.max(0, usage.campaign_slots - usage.campaign_slots_used)} hint={`of ${usage.campaign_slots}`} />
            </li>
            <li>
              <StatCard icon={ConnectionIcon} tone="live" label="Ad accounts free" value={Math.max(0, usage.connected_accounts - usage.connected_accounts_used)} hint={`of ${usage.connected_accounts}`} />
            </li>
          </ul>

          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
            <SectionCard
              icon={SparkleIcon}
              tone="creative"
              title="This month's allowance"
              titleId="allowance-title"
              description={`${left} credits left. Monthly credits are spent first, then top-ups, which never expire.`}
              footer={
                canBuy && subscribed && topUps.length > 0 ? (
                  <>
                    <span className="text-xs text-muted-foreground">{price(topUps[0])} · opens Paddle checkout</span>
                    <Button className="ml-auto" onClick={() => buy("top_up", topUps[0].code)} loading={busy === topUps[0].code} loadingText="Opening checkout…" disabled={busy !== null}>
                      <Plus />
                      Buy {topUps[0].top_up_credits} credits
                    </Button>
                  </>
                ) : undefined
              }
            >
              <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr))]">
                <Meter icon={SparkleIcon} label="Monthly credits used" used={used} total={allowance} hint={ends ? `Unused credits expire ${formatDay(ends)}` : renews ? `Resets ${formatDay(renews)}` : "Resets each billing month"} />
                <Meter icon={HangerIcon} label="Campaign slots" used={usage.campaign_slots_used} total={usage.campaign_slots} hint="Active, from brief to live" />
                <Meter icon={ConnectionIcon} label="Ad accounts" used={usage.connected_accounts_used} total={usage.connected_accounts} hint="Connected to Meta" />
                <div className="grid content-between gap-2 rounded-2xl border border-border bg-muted/50 p-4">
                  <span className="text-sm font-bold">Top-up credits</span>
                  <span className="text-3xl font-extrabold tabular-nums">{usage.top_up_credits}</span>
                  <span className="text-xs text-muted-foreground">Never expire · used after monthly credits</span>
                </div>
              </div>
            </SectionCard>

            <SectionCard
              icon={BudgetIcon}
              tone="sun"
              title="Your plan"
              titleId="plan-title"
              action={
                <Badge variant={readOnly ? "danger" : usage.plan.code ? "success" : "muted"}>
                  {readOnly ? "Read-only" : usage.plan.code ? (subscription?.status === "trialing" ? "Trial" : "Active") : "None"}
                </Badge>
              }
              className="bg-linear-to-br from-seashell to-card"
            >
              <div className="grid gap-4">
                <div>
                  <p className="text-4xl font-extrabold tracking-tight">{usage.plan.name ?? "No plan"}</p>
                  {usage.plan.code && <p className="font-mono text-xs text-muted-foreground">{usage.plan.code}</p>}
                </div>
                <dl className="grid grid-cols-2 gap-2.5 text-sm">
                  <div className="rounded-xl bg-card px-3.5 py-3">
                    <dt className="text-xs font-semibold text-muted-foreground">{ends ? "Ends" : "Renews"}</dt>
                    <dd className="font-bold">
                      {nextDate ? formatDay(nextDate) : "—"}
                    </dd>
                  </div>
                  <div className="rounded-xl bg-card px-3.5 py-3">
                    <dt className="text-xs font-semibold text-muted-foreground">Payments by</dt>
                    <dd className="font-bold">Paddle (sandbox)</dd>
                  </div>
                  <div className="col-span-2 flex items-center gap-3 rounded-xl bg-card px-3.5 py-3">
                    <CreditCard className="size-5 shrink-0" aria-hidden="true" />
                    <div className="grid">
                      <dt className="text-xs font-semibold text-muted-foreground">Payment method, invoices and cancellation</dt>
                      <dd className="font-bold">In the Paddle billing portal</dd>
                    </div>
                  </div>
                </dl>
                {canManage ? (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="default" onClick={() => setTab("plans")}>
                      <Sparkles />
                      {subscribed ? "Compare plans" : "Choose a plan"}
                    </Button>
                    {subscribed && (
                      <Button variant="outline" onClick={portal} loading={busy === "portal"} loadingText="Opening portal…">
                        <ArrowUpRight />
                        Open billing portal
                      </Button>
                    )}
                  </div>
                ) : (
                  <p className="flex items-center gap-2 text-xs text-muted-foreground">
                    <LockIcon className="size-4" />
                    Only the Owner can change the plan or payment details.
                  </p>
                )}
              </div>
            </SectionCard>
          </div>

          <SectionCard
            icon={SparkleIcon}
            tone="neutral"
            title="What costs credits"
            titleId="rates-title"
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
                {PRICED_ACTIONS.flatMap(([operation, label]) => {
                  const rate = rates.find((r) => r.operation === operation);
                  return rate ? [[label, rate.credits] as const] : [];
                }).map(([label, n]) => (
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
        </TabsContent>

        <TabsContent value="plans" className="grid gap-8 [&>*]:min-w-0">
          <PlanCards
            plans={plans}
            currentCode={usage.plan.source === "subscription" ? usage.plan.code : null}
            waitingPlan={waitingPlan}
            subscribed={subscribed}
            canManage={canManage}
            canCheckout={canBuy}
            busy={busy}
            onSubscribe={(code) => buy("subscription", code)}
            onSwitch={chooseSwitch}
            onContact={() => setNote("Scale is a preview. Plans beyond Growth are agreed directly with the AdAura team.")}
          />
        </TabsContent>
      </Tabs>

      {change && (
        <ChangePlanDialog
          change={change}
          currentName={usage.plan.name ?? "your plan"}
          ends={ends}
          busy={busy === "switch"}
          problem={refusal}
          onConfirm={() => confirmSwitch(change)}
          onPortal={portal}
          onClose={() => setChange(null)}
        />
      )}
    </div>
  );
}
