"use client";

import { ArrowUpRight, CreditCard } from "lucide-react";
import { FormMessage } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { money } from "@/features/billing/plan-cards";
import { formatDay } from "@/features/shared/format";
import type { components } from "@/server/api-schema";

export type PlanChange = components["schemas"]["PlanChangeOut"];

const limitWords = { campaign_slots: "campaign slots", connected_accounts: "ad accounts" } as const;

/** Words for each kind of change; the numbers come from the API's preview. */
const copy: Record<PlanChange["kind"], { title: (plan: string) => string; confirm: (plan: string, due: string) => string }> = {
  upgrade: { title: (plan) => `Upgrade to ${plan}`, confirm: (plan, due) => `Pay ${due} and upgrade` },
  downgrade: { title: (plan) => `Switch to ${plan}`, confirm: (plan) => `Switch to ${plan}` },
  keep: { title: (plan) => `Keep ${plan}`, confirm: (plan) => `Keep ${plan}` },
};

type Props = {
  change: PlanChange;
  currentName: string;
  /** The date a scheduled cancellation takes effect, if there is one. */
  ends: string | null;
  busy: boolean;
  problem: { code: string; message: string } | null;
  onConfirm: () => void;
  onPortal: () => void;
  onClose: () => void;
};

/** What a plan change costs and when it starts, before the Owner confirms (UI contract 13; FR-139). */
export function ChangePlanDialog({ change, currentName, ends, busy, problem, onConfirm, onPortal, onClose }: Props) {
  const { kind, plan_name: plan } = change;
  const due = money(change.due_now_minor, change.currency);
  const starts = change.starts_at ? formatDay(change.starts_at) : null;
  const rows: [string, string][] = [
    ["Pay today", due],
    ...(kind === "upgrade" ? ([["Credits added now", `${change.credits_added}`]] as [string, string][]) : []),
    ["Starts", starts ?? "Now"],
    ends
      ? ["Ends", formatDay(ends)]
      : [change.renews_at ? `From ${formatDay(change.renews_at)}` : "Each renewal", `${money(change.price_minor, change.currency)} and ${change.monthly_credits} credits a month`],
  ];

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="rounded-3xl sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-xl font-extrabold">{copy[kind].title(plan)}</DialogTitle>
          <DialogDescription>
            {kind === "upgrade" && "You pay the difference for the rest of this month and get the same share of the extra credits. Unused credits stay."}
            {kind === "downgrade" && `You keep ${currentName}, with its credits and limits, until ${starts ?? "your renewal"}. There is no refund, and you can undo this before then.`}
            {kind === "keep" && `The switch to the smaller plan is cancelled. ${plan} simply continues.`}
          </DialogDescription>
        </DialogHeader>
        <dl className="grid gap-px overflow-hidden rounded-2xl border border-border bg-border text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-4 bg-card px-4 py-3">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-right font-bold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        {change.over_limits.length > 0 && (
          <FormMessage tone="info">
            You use more {change.over_limits.map((limit) => limitWords[limit]).join(" and ")} than {plan} includes. Nothing is removed, but you can&apos;t add new ones until you are below the limit.
          </FormMessage>
        )}
        {problem && (
          <FormMessage tone="error" role="alert">
            {problem.message}
          </FormMessage>
        )}
        <DialogFooter className="gap-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          {problem?.code === "payment_declined" ? (
            <Button type="button" onClick={onPortal}>
              <ArrowUpRight />
              Update payment method
            </Button>
          ) : (
            <Button type="button" onClick={onConfirm} loading={busy} loadingText={kind === "upgrade" ? "Paying…" : "Saving…"}>
              <CreditCard />
              {copy[kind].confirm(plan, due)}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
