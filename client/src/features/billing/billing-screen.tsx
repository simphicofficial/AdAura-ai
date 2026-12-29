"use client";

import { CreditCard } from "lucide-react";
import { SettingsLinks } from "../organization/settings-links";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FormMessage } from "@/components/app/page";
import { SectionCard } from "@/components/app/surface";
import { CreditsIcon, LockIcon, PaymentsIcon, PlansIcon, SparkleIcon, SubscriptionIcon, WarningIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { changePlan, openPortal, previewPlanChange, startCheckout } from "@/features/billing/actions";
import { ChangePlanDialog, type PlanChange } from "@/features/billing/change-plan-dialog";
import { checkoutConfigured, openCheckout } from "@/features/billing/paddle";
import { type CatalogPlan, PlanCards, price } from "@/features/billing/plan-cards";
import { formatDay } from "@/features/shared/format";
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

function Meter({ label, used, total }: { label: string; used: number; total: number }) {
  return <div className="bl-meter">
    <div className="bl-row"><strong>{label}</strong><p>{used} of {total}</p></div>
    <div className="bl-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.min(used,total)}><div style={{width: (total ? Math.min(100,100*used/total) : 0)+"%"}}/></div>
  </div>;
}

function expand(id: string) {
  const section = document.getElementById(id);
  if (section instanceof HTMLDetailsElement) {
    section.open = true;
    section.querySelector("summary")?.focus({preventScroll:true});
    section.scrollIntoView({block:"nearest"});
  }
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
  const subscriptions = plans.filter(p=>p.kind === "subscription");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<{ baseline: string; paid: boolean } | null>(null);
  const [change, setChange] = useState<PlanChange | null>(null);
  const [refusal, setRefusal] = useState<{ code: string; message: string } | null>(null);
  const [timedOut, setTimedOut] = useState(false);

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
  const expired = waiting !== null && !confirmed && timedOut;
  const renews = subscription?.next_billed_at ?? subscription?.current_period_end ?? null;
  // A scheduled cancel means no renewal: the plan, and its unused monthly credits, end on that date.
  const ends = subscription?.scheduled_change === "cancel" ? subscription.scheduled_change_at : null;
  const nextDate = ends ?? renews;

  useEffect(() => {
    if (!waiting || confirmed || expired) return;
    const id = window.setInterval(() => router.refresh(), POLL_MS);
    const timeout = window.setTimeout(() => setTimedOut(true), CONFIRM_MS);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(timeout);
    };
  }, [waiting, confirmed, expired, router]);

  function waitFor(baseline: string, paid: boolean) {
    setTimedOut(false);
    setWaiting({ baseline, paid });
    expand("subscription");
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
    <div className="workspace-settings biz-settings bl">
      <header><div><small>Workspace settings</small><h1>Billing <em>&amp; plans.</em></h1></div>
        {canManage && <button className="cm-primary" onClick={()=>expand("credits")}><span aria-hidden="true">＋&nbsp;</span>Buy credits</button>}
      </header>
      <SettingsLinks active="/billing"/>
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

        {problem && <FormMessage tone="error">{problem}</FormMessage>}
        {note && <FormMessage tone="info">{note}</FormMessage>}
      </div>

      <div className="bl-menu" role="region" aria-label="Billing summary">
        <details id="subscription" open>
          <summary><span className="bl-icon"><SubscriptionIcon size={20}/></span><strong>Subscription</strong><p>{usage.plan.name ?? "No plan"}{current && " \u00b7 "+price(current)+"/mo"}</p></summary>
          <div className="bs-stack"><div className="bl-pair">
            <section className="bs-card bl-tint">
              <div className="bl-row"><small>Current plan</small><span className="bl-state">{readOnly?"Read-only":usage.plan.code?"Active":"No plan"}</span></div>
              <div className="bs-copy"><div className="bl-number">{usage.plan.name ?? "Choose a plan"}</div>
                <p>{current && price(current)+" / month"}{nextDate && (ends?" \u00b7 Ends ":" \u00b7 Renews ")+formatDay(nextDate)}</p>
              </div>
              {ends && <p>Unused credits expire {formatDay(ends)}</p>}
              <button className="bs-btn" onClick={()=>expand("plans")}>Compare plans ↓</button>
            </section>
            <section className="bs-card"><h2>Workspace limits</h2>
              <Meter label="Campaigns" used={usage.campaign_slots_used} total={usage.campaign_slots}/>
              <Meter label="Ad accounts" used={usage.connected_accounts_used} total={usage.connected_accounts}/>
            </section>
          </div></div>
        </details>
        <details id="credits">
          <summary><span className="bl-icon"><CreditsIcon size={20}/></span><strong>Credits</strong><p>{left} available</p></summary>
          <div className="bs-stack">
            <div className="bl-pair">
              <section className="bs-card"><small>Available credits</small><div className="bl-number">{left}</div>
                <p>{usage.monthly_credits} monthly credits and {usage.top_up_credits} extra credits. Extra credits never expire.</p>
                {canBuy && subscribed && topUps.length>0 ? topUps.map(t=><Button key={t.code} onClick={()=>buy("top_up",t.code)} disabled={busy!==null} loading={busy===t.code}>Buy {t.top_up_credits} credits · {price(t)}</Button>) :
                  <p>{!canManage?"Only the Owner can buy credits.":!subscribed?"Subscribe to a plan to buy extra credits.":"Credit checkout is unavailable."}</p>}
              </section>
              <section className="bs-card"><strong>This month</strong><Meter label="Monthly credits used" used={used} total={allowance}/><p>{nextDate ? (ends ? "Ends " : "Resets ")+formatDay(nextDate) : "Monthly credits are spent first."}</p></section>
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
          </div>
        </details>
        <details>
          <summary><span className="bl-icon"><PaymentsIcon size={20}/></span><strong>Payments</strong><p>Paddle sandbox</p></summary>
          <div className="bs-stack"><section className="bs-card"><h2>Payment method and invoices</h2>
            <p>Manage payment details, billing history and cancellation in the Paddle test portal.</p>
            {subscribed && canManage ? <Button onClick={portal} loading={busy==="portal"} disabled={busy!==null}>Open billing portal</Button> :
            <p>{canManage?"No active subscription.":"Only the Owner can manage payments."}</p>}
          </section></div>
        </details>
        <details id="plans" open={!usage.plan.code}>
          <summary><span className="bl-icon"><PlansIcon size={20}/></span><strong>Compare plans</strong><p>{subscriptions.length+1} plans</p></summary>
          <div className="bs-stack">
            {canManage && !checkoutConfigured && <p>Paddle checkout is not configured for this site yet.</p>}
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
            onContact={() => setNote("Scale is a custom plan. Its price and limits are agreed directly with the AdAura team.")}
          />
          </div>
        </details>
      </div>
      <p className="text-center">Paddle sandbox · Test payments only. No real money is charged.</p>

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
