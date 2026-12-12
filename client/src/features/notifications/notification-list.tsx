"use client";

import { Archive, ArrowRight, BellOff, CheckCheck, Circle } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { AutoGrid, SectionCard, StatCard } from "@/components/app/surface";
import { ApproveIcon, BellIcon, BudgetIcon, ConnectionIcon, OccasionIcon, SparkleIcon, WarningIcon, type AppIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Notice } from "@/features/preview/sample";
import { cn } from "@/lib/utils";

type Tone = "approval" | "brief" | "creative" | "live" | "sun" | "neutral";
const kinds: Record<Notice["kind"], { icon: AppIcon; tone: Tone; label: string; group: Filter }> = {
  approval: { icon: ApproveIcon, tone: "approval", label: "Approvals", group: "approvals" },
  decline: { icon: WarningIcon, tone: "approval", label: "Results", group: "results" },
  account: { icon: ConnectionIcon, tone: "brief", label: "Accounts", group: "system" },
  job: { icon: SparkleIcon, tone: "creative", label: "Background work", group: "results" },
  occasion: { icon: OccasionIcon, tone: "live", label: "Occasions", group: "system" },
  billing: { icon: BudgetIcon, tone: "sun", label: "Billing", group: "system" },
};

const tiles: Record<Tone, string> = {
  approval: "bg-stage-approval text-stage-approval-ink",
  brief: "bg-stage-brief text-stage-brief-ink",
  creative: "bg-stage-creative text-stage-creative-ink",
  live: "bg-stage-live text-stage-live-ink",
  sun: "bg-sun text-foreground",
  neutral: "bg-muted text-foreground",
};

type Filter = "all" | "unread" | "approvals" | "results" | "system";
const filters: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "unread", label: "Unread" },
  { id: "approvals", label: "Approvals" },
  { id: "results", label: "Results & work" },
  { id: "system", label: "Accounts & billing" },
];

/** "Today", "Yesterday" or the date, measured against the newest notice so sample data reads naturally. */
function dayGroup(when: string, newest: Date) {
  const day = new Date(when);
  const diff = Math.round((Date.UTC(newest.getFullYear(), newest.getMonth(), newest.getDate()) - Date.UTC(day.getFullYear(), day.getMonth(), day.getDate())) / 86_400_000);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return "Earlier this week";
  return new Intl.DateTimeFormat("en", { month: "long", year: "numeric" }).format(day);
}

const timeOf = (when: string) => new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" }).format(new Date(when));

/** In-app notifications (FR-121–127): approvals waiting, finished jobs, declines, account and billing events. */
export function NotificationList({ initial }: { initial: Notice[] }) {
  const [items, setItems] = useState(initial);
  const [filter, setFilter] = useState<Filter>("all");
  const [email, setEmail] = useState({ approvals: true, results: true, system: false });

  const unread = items.filter((n) => n.unread).length;
  const count = (f: Filter) => (f === "all" ? items.length : f === "unread" ? unread : items.filter((n) => kinds[n.kind].group === f).length);
  const shown = items.filter((n) => (filter === "all" ? true : filter === "unread" ? n.unread : kinds[n.kind].group === filter));
  const groups = useMemo(() => {
    const newest = new Date(Math.max(...items.map((n) => +new Date(n.when))));
    const out = new Map<string, Notice[]>();
    [...shown].sort((a, b) => +new Date(b.when) - +new Date(a.when)).forEach((n) => {
      const g = dayGroup(n.when, newest);
      out.set(g, [...(out.get(g) ?? []), n]);
    });
    return [...out.entries()];
  }, [shown, items]);

  const mark = (id: string, unread: boolean) => setItems((list) => list.map((x) => (x.id === id ? { ...x, unread } : x)));

  return (
    <div className="grid gap-6">
      <AutoGrid min="13rem" fit aria-label="Notification summary" as="ul">
        <li>
          <StatCard icon={BellIcon} tone="sun" label="Unread" value={unread} hint={unread ? "Waiting for you" : "All caught up"} />
        </li>
        <li>
          <StatCard
            icon={ApproveIcon}
            tone="approval"
            label="Approvals waiting"
            value={items.filter((n) => n.kind === "approval" && n.unread).length}
            hint="Plans, content and changes"
          />
        </li>
        <li>
          <StatCard icon={WarningIcon} tone="brief" label="Results alerts" value={items.filter((n) => n.kind === "decline").length} hint="Ads losing clicks" />
        </li>
      </AutoGrid>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-labelledby="list-title" className="grid min-w-0 gap-4">
          <h2 id="list-title" className="sr-only">
            Notifications
          </h2>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div role="group" aria-label="Show" className="flex flex-wrap gap-1 rounded-xl border border-border bg-muted p-1">
              {filters.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={filter === f.id}
                  onClick={() => setFilter(f.id)}
                  className={cn(
                    "inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-sm font-bold transition-colors focus-visible:ring-3 focus-visible:ring-sun/60 focus-visible:outline-none",
                    filter === f.id ? "bg-card text-foreground shadow-card" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {f.id === "unread" ? `Unread (${unread})` : f.label}
                  {f.id !== "unread" && (
                    <span className={cn("rounded-full px-1.5 text-[0.7rem] tabular-nums", filter === f.id ? "bg-sun" : "bg-card")}>{count(f.id)}</span>
                  )}
                </button>
              ))}
            </div>
            <Button variant="outline" size="sm" disabled={unread === 0} onClick={() => setItems(items.map((n) => ({ ...n, unread: false })))}>
              <CheckCheck />
              Mark all as read
            </Button>
          </div>

          {groups.length === 0 ? (
            <div className="grid justify-items-center gap-3 rounded-2xl border-2 border-dashed border-input bg-card px-6 py-14 text-center">
              <span className="grid size-12 place-items-center rounded-2xl bg-sun-soft" aria-hidden="true">
                <BellOff className="size-5" />
              </span>
              <p className="font-bold">You&apos;re all caught up.</p>
              <p className="max-w-sm text-sm text-muted-foreground">New approvals, results alerts and account events appear here as they happen.</p>
            </div>
          ) : (
            groups.map(([label, list]) => (
              <section key={label} aria-label={label} className="grid gap-2.5">
                <h3 className="px-1 text-[0.72rem] font-bold tracking-[0.06em] text-muted-foreground uppercase">{label}</h3>
                <ul className="grid overflow-hidden rounded-2xl border border-border bg-card shadow-card">
                  {list.map((n) => {
                    const k = kinds[n.kind];
                    const Icon = k.icon;
                    return (
                      <li
                        key={n.id}
                        className={cn(
                          "relative flex flex-wrap items-start gap-4 border-b border-border p-4 last:border-b-0 md:px-5",
                          n.unread && "bg-sun-soft/45 before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-sun",
                        )}
                      >
                        <span className={cn("grid size-11 shrink-0 place-items-center rounded-xl", tiles[k.tone])} aria-hidden="true">
                          <Icon className="size-5" />
                        </span>
                        <div className="min-w-[12rem] flex-1">
                          <p className="flex flex-wrap items-center gap-2">
                            <strong className="font-bold">{n.title}</strong>
                            {n.unread && <span className="rounded-full bg-foreground px-2 py-0.5 text-[0.6875rem] font-bold text-background">New</span>}
                          </p>
                          <p className="mt-0.5 text-sm text-muted-foreground">{n.body}</p>
                          <p className="mt-1.5 text-xs font-semibold text-muted-foreground">
                            {k.label} · {timeOf(n.when)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button variant="ghost" size="icon-sm" aria-label={n.unread ? `Mark "${n.title}" as read` : `Mark "${n.title}" as unread`} onClick={() => mark(n.id, !n.unread)}>
                                {n.unread ? <CheckCheck /> : <Circle />}
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>{n.unread ? "Mark as read" : "Mark as unread"}</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button variant="ghost" size="icon-sm" aria-label={`Dismiss "${n.title}"`} onClick={() => setItems((l) => l.filter((x) => x.id !== n.id))}>
                                <Archive />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Dismiss</TooltipContent>
                          </Tooltip>
                          <Button asChild size="sm" variant={n.unread ? "default" : "outline"}>
                            <Link href={n.href} onClick={() => mark(n.id, false)}>
                              {n.action}
                              <ArrowRight />
                            </Link>
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
        </section>

        <aside className="grid gap-4 xl:sticky xl:top-24">
          <SectionCard icon={BellIcon} tone="sun" title="Email me about" titleId="email-prefs-title" description="In-app notifications always appear here.">
            <div className="grid gap-3">
              {(
                [
                  ["approvals", "Approvals waiting", "Plans, content, publishing and live changes."],
                  ["results", "Results and finished work", "Declining ads and completed generation."],
                  ["system", "Accounts and billing", "Expired connections, payments and renewals."],
                ] as const
              ).map(([key, label, hint]) => (
                <label key={key} htmlFor={`email-${key}`} className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-muted/60 p-3.5">
                  <span className="grid flex-1 gap-0.5">
                    <span className="text-sm font-bold">{label}</span>
                    <span className="text-xs text-muted-foreground">{hint}</span>
                  </span>
                  <Switch id={`email-${key}`} checked={email[key]} onCheckedChange={(v) => setEmail((e) => ({ ...e, [key]: v }))} />
                </label>
              ))}
              <p className="text-xs text-muted-foreground">Preview: email preferences are not saved yet.</p>
            </div>
          </SectionCard>
        </aside>
      </div>
    </div>
  );
}
