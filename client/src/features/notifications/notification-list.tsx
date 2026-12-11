"use client";

import Link from "next/link";
import { useState } from "react";
import { IconTile } from "@/components/app/sunny";
import { ApproveIcon, BudgetIcon, ConnectionIcon, OccasionIcon, SparkleIcon, WarningIcon, type AppIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { Notice } from "@/features/preview/sample";
import { formatDay } from "@/features/shared/format";
import { cn } from "@/lib/utils";

const kinds: Record<Notice["kind"], { icon: AppIcon; tone: "approval" | "brief" | "creative" | "live" | "sun" | "neutral"; label: string }> = {
  approval: { icon: ApproveIcon, tone: "approval", label: "Approvals" },
  decline: { icon: WarningIcon, tone: "approval", label: "Results" },
  account: { icon: ConnectionIcon, tone: "brief", label: "Accounts" },
  job: { icon: SparkleIcon, tone: "creative", label: "Background work" },
  occasion: { icon: OccasionIcon, tone: "live", label: "Occasions" },
  billing: { icon: BudgetIcon, tone: "sun", label: "Billing" },
};

/** In-app notifications (FR-121–127): approvals waiting, finished jobs, declines, account and billing events. */
export function NotificationList({ initial }: { initial: Notice[] }) {
  const [items, setItems] = useState(initial);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const shown = filter === "unread" ? items.filter((n) => n.unread) : items;
  const unread = items.filter((n) => n.unread).length;

  return (
    <section aria-labelledby="list-title" className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="list-title" className="sr-only">
          Notifications
        </h2>
        <div role="group" aria-label="Show" className="flex rounded-xl bg-card p-1">
          {(["all", "unread"] as const).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={cn("h-9 rounded-lg px-4 text-sm font-bold", filter === f ? "bg-foreground text-background" : "text-muted-foreground")}
            >
              {f === "all" ? "All" : `Unread (${unread})`}
            </button>
          ))}
        </div>
        <Button variant="outline" size="sm" disabled={unread === 0} onClick={() => setItems(items.map((n) => ({ ...n, unread: false })))}>
          Mark all as read
        </Button>
      </div>
      {shown.length === 0 ? (
        <p className="rounded-2xl bg-card p-10 text-center text-sm text-muted-foreground">You&apos;re all caught up.</p>
      ) : (
        <ul className="grid gap-3">
          {shown.map((n) => {
            const k = kinds[n.kind];
            return (
              <li key={n.id} className={cn("flex flex-wrap items-start gap-4 rounded-2xl bg-card p-4 md:p-5", n.unread && "ring-2 ring-sun")}>
                <IconTile icon={k.icon} tone={k.tone} />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <strong className="font-bold">{n.title}</strong>
                    {n.unread && <span className="rounded-full bg-sun px-2 py-0.5 text-[0.6875rem] font-bold">New</span>}
                  </p>
                  <p className="mt-0.5 text-sm text-muted-foreground">{n.body}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {k.label} · {formatDay(n.when)}
                  </p>
                </div>
                <Button asChild size="sm" variant={n.unread ? "default" : "outline"}>
                  <Link href={n.href} onClick={() => setItems(items.map((x) => (x.id === n.id ? { ...x, unread: false } : x)))}>
                    {n.action}
                  </Link>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
