"use client";

import { useState } from "react";
import { FormMessage, SectionTitle } from "@/components/app/page";
import { IconTile } from "@/components/app/sunny";
import { BudgetIcon, CheckIcon, LockIcon, PlusIcon, SparkleIcon, WarningIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { billing, rates } from "@/features/preview/sample";
import { formatDay } from "@/features/shared/format";
import { cn } from "@/lib/utils";

export type BillingState = "active" | "pending" | "empty" | "readonly";

function Meter({ label, used, total, hint }: { label: string; used: number; total: number; hint?: string }) {
  const pct = Math.min(100, Math.round((used / total) * 100));
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-bold">{label}</span>
        <span className="tabular-nums">
          <strong className="font-extrabold">{used}</strong> of {total}
        </span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-muted" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={used}>
        <div className={cn("h-full rounded-full", pct >= 90 ? "bg-danger" : "bg-foreground")} style={{ width: `${pct}%` }} />
      </div>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

/** Plan, allowance and Paddle sandbox checkout (UI contract 13, 15; FR-128–138, D23). Preview only. */
export function BillingScreen({ initial, canManage }: { initial: BillingState; canManage: boolean }) {
  const [state, setState] = useState<BillingState>(initial);
  const used = state === "empty" ? billing.credits.monthly : billing.credits.used;
  const topUps = state === "empty" ? 0 : billing.credits.topUps;
  const left = billing.credits.monthly - used + topUps;

  function checkout() {
    setState("pending");
    window.setTimeout(() => setState("active"), 3000);
  }

  return (
    <div className="grid gap-6 [&>*]:min-w-0">
      <p className="flex items-center gap-3 rounded-2xl bg-sun-soft px-5 py-3 text-sm">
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
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl bg-danger-soft px-5 py-4 text-sm text-danger">
            <WarningIcon className="size-5 shrink-0" />
            <p className="min-w-0 flex-1">
              <strong className="font-bold">Your renewal payment failed on 24 Nov.</strong> The workspace is read-only: you can view everything and pause
              live ads, but not generate, approve or publish.
            </p>
            {canManage && (
              <Button size="sm" onClick={() => setState("active")}>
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
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card role="region" aria-labelledby="plan-title">
          <CardHeader className="flex items-start gap-3">
            <IconTile icon={BudgetIcon} tone="sun" />
            <div className="min-w-0 flex-1">
              <SectionTitle id="plan-title">Your plan</SectionTitle>
              <p className="text-sm text-muted-foreground">{billing.plan.id}</p>
            </div>
            <Badge variant={state === "readonly" ? "danger" : "success"}>{state === "readonly" ? "Payment failed" : "Active"}</Badge>
          </CardHeader>
          <CardContent className="grid gap-4">
            <p className="text-3xl font-extrabold">{billing.plan.name}</p>
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs font-bold text-muted-foreground uppercase">{state === "readonly" ? "Was due" : "Renews"}</dt>
                <dd className="font-semibold">{state === "readonly" ? "24 Nov 2026" : formatDay(billing.plan.renews)}</dd>
              </div>
              <div>
                <dt className="text-xs font-bold text-muted-foreground uppercase">Payments by</dt>
                <dd className="font-semibold">Paddle (sandbox)</dd>
              </div>
            </dl>
            {canManage && (
              <Button variant="outline" className="justify-self-start">
                Open billing portal
              </Button>
            )}
          </CardContent>
        </Card>

        <Card role="region" aria-labelledby="allowance-title">
          <CardHeader>
            <SectionTitle id="allowance-title">This month&apos;s allowance</SectionTitle>
            <p className="text-sm text-muted-foreground">
              {left} credits left. Monthly credits are spent first, then top-ups, which never expire.
            </p>
          </CardHeader>
          <CardContent className="grid gap-5">
            <Meter label="Monthly credits used" used={used} total={billing.credits.monthly} hint={`Resets ${formatDay(billing.plan.renews)}`} />
            <p className="flex items-center justify-between text-sm">
              <span className="font-bold">Top-up credits</span>
              <span className="tabular-nums">{topUps}</span>
            </p>
            <Meter label="Campaign slots" used={billing.slots.used} total={billing.slots.total} hint="Active campaigns, from brief to live" />
            <Meter label="Ad accounts" used={billing.accounts.used} total={billing.accounts.total} />
            {canManage && state !== "readonly" && (
              <div className="flex flex-wrap items-center gap-3">
                <Button onClick={checkout} disabled={state === "pending"}>
                  <PlusIcon />
                  Buy {billing.topUp.credits} credits
                </Button>
                <span className="text-xs text-muted-foreground">{billing.topUp.id} · opens Paddle checkout</span>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card role="region" aria-labelledby="plans-title">
        <CardHeader>
          <SectionTitle id="plans-title">Plans</SectionTitle>
          <p className="text-sm text-muted-foreground">Change takes effect after Paddle confirms. Your credits so far are kept.</p>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-4 md:grid-cols-2">
            {billing.plans.map((p) => {
              const current = p.id === billing.plan.id;
              return (
                <li key={p.id} className={cn("grid gap-3 rounded-2xl border-2 p-5", current ? "border-foreground bg-sun-soft" : "border-border")}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xl font-extrabold">{p.name}</p>
                    {current && <Badge variant="default">Current plan</Badge>}
                  </div>
                  <p className="text-sm text-muted-foreground">{p.blurb}</p>
                  <ul className="grid gap-1.5 text-sm">
                    {[`${p.credits} credits a month`, `${p.slots} campaign slots`, `${p.accounts} Meta ad ${p.accounts === 1 ? "account" : "accounts"}`].map((f) => (
                      <li key={f} className="flex items-center gap-2">
                        <CheckIcon className="size-4 text-success" strokeWidth={2.2} />
                        {f}
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground">Test price · {p.id}</p>
                  {canManage && !current && state !== "readonly" && (
                    <Button variant="outline" onClick={checkout} className="justify-self-start">
                      Switch to {p.name}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card role="region" aria-labelledby="rates-title">
          <CardHeader>
            <SectionTitle id="rates-title">What costs credits</SectionTitle>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-2 text-sm">
              {[
                ["Campaign plan", rates.plan],
                ["Fashion model", rates.model],
                ["Product fitting", rates.fitting],
                ["Each visual in a set", rates.visual],
                ["Change a visual with an instruction", rates.instruction],
                ["Rewrite a text", rates.rewrite],
                ["Replacement for a declining ad", rates.replacement],
              ].map(([label, n]) => (
                <li key={label} className="flex items-center justify-between gap-2 border-b pb-2 last:border-0">
                  <span className="flex items-center gap-2">
                    <SparkleIcon className="size-4 text-muted-foreground" />
                    {label}
                  </span>
                  <span className="font-bold tabular-nums">{n}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 flex items-start gap-2 text-xs text-muted-foreground">
              <LockIcon className="size-4 shrink-0" />
              Approving, editing by hand, publishing and reading results are free. Failed generations are never charged.
            </p>
          </CardContent>
        </Card>
        <Card role="region" aria-labelledby="history-title">
          <CardHeader>
            <SectionTitle id="history-title">Payment history</SectionTitle>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-2 text-sm">
              {billing.invoices.map((i) => (
                <li key={i.date + i.what} className="flex items-center justify-between gap-2 border-b pb-2 last:border-0">
                  <span>
                    <span className="font-semibold">{i.what}</span>
                    <span className="block text-xs text-muted-foreground">{formatDay(i.date)}</span>
                  </span>
                  <Badge variant="muted">{i.status}</Badge>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
