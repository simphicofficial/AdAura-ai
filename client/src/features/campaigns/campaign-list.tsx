"use client";

import { Search } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { ArrowIcon, HangerIcon, PlusIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { categories, type Category } from "@/features/overview/categories";
import { formatDay, objectiveLabels } from "@/features/shared/format";
import { cn } from "@/lib/utils";
import type { components } from "@/server/api-schema";
import { campaignState, campaignStates, nextStep, type CampaignState } from "./stages";
import { RowMenu } from "./row-menu";

export type Campaign = components["schemas"]["CampaignSummary"];

const card = "rounded-[20px] border border-border bg-card shadow-elevation";
const columns = "@3xl:grid-cols-[minmax(0,2.1fr)_1fr_1fr_1fr_minmax(12rem,1.2fr)]";

const badgeTone: Record<CampaignState, string> = {
  live: "bg-onyx text-white",
  scheduled: "bg-seashell text-rusty-spice",
  approval: "bg-seashell text-rusty-spice",
  paused: "bg-seashell text-rusty-spice",
  problem: "bg-seashell text-rusty-spice",
  draft: "bg-bright-snow",
  ended: "bg-bright-snow",
};

function StateBadge({ state }: { state: CampaignState }) {
  return (
    <span className={cn("inline-flex w-fit items-center gap-2 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap", badgeTone[state])}>
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", state === "live" ? "bg-crimson-carrot" : "bg-current")} />
      {campaignStates[state]}
    </span>
  );
}

/** The counts above the list; each one filters it. */
const metrics: [status: "all" | CampaignState, label: string][] = [
  ["all", "All campaigns"],
  ["live", "Live"],
  ["approval", "Needs approval"],
  ["draft", "In progress"],
];

/** The campaign to pick up: one waiting for approval, then one in progress, then a live one. */
function focusOf(campaigns: Campaign[]) {
  for (const state of ["approval", "draft", "live"] as const) {
    const found = campaigns.find((c) => campaignState(c) === state);
    if (found) return found;
  }
  return campaigns[0];
}

export function CampaignList({ campaigns, canCreate, category }: { campaigns: Campaign[]; canCreate: boolean; category: Category }) {
  const params = useSearchParams();
  const asked = params.get("status") ?? "all";
  // Anything else typed into the address shows everything.
  const status = Object.hasOwn(campaignStates, asked) ? (asked as CampaignState) : "all";
  const query = params.get("q") ?? "";

  // Filters live in the address, so a reload or a shared link shows the same list.
  function hrefWith(changes: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value && value !== "all") next.set(key, value);
      else next.delete(key);
    }
    return next.size ? `/campaigns?${next}` : "/campaigns";
  }
  const filter = (changes: Record<string, string>) => window.history.replaceState(null, "", hrefWith(changes));
  const showDetails = (campaign: string) => filter({ campaign });

  // The search box keeps its own text: the address updates a moment later, and writing that back would move
  // the cursor. It takes the address's text only when something else changed it, such as Clear filters.
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (search.current && search.current !== document.activeElement) search.current.value = query;
  }, [query]);

  const states = campaigns.map(campaignState);
  const needle = query.trim().toLowerCase();
  const shown = campaigns.filter(
    (c) => (status === "all" || campaignState(c) === status) && `${c.name} ${c.product_name}`.toLowerCase().includes(needle),
  );
  const focus = focusOf(campaigns);
  const step = focus && nextStep(focus);
  const art = categories[category];
  // "Needs attention" is offered only when a campaign is in that state.
  const options = (Object.keys(campaignStates) as CampaignState[]).filter((s) => s !== "problem" || s === status || states.includes(s));

  return (
    <div className="@container grid gap-5">
      <div role="group" aria-label="Campaign counts" className={cn(card, "grid grid-cols-2 gap-1 p-1.5 @2xl:grid-cols-4")}>
        {metrics.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={status === value}
            onClick={() => filter({ status: value })}
            className="flex items-center justify-between gap-2 rounded-2xl px-4 py-4 text-left text-sm font-medium hover:bg-bright-snow focus-visible:outline-2 focus-visible:outline-rusty-spice aria-pressed:bg-seashell aria-pressed:text-rusty-spice sm:px-5"
          >
            {label}
            <strong className="text-2xl leading-none font-semibold tracking-tight tabular-nums">
              {value === "all" ? campaigns.length : states.filter((s) => s === value).length}
            </strong>
          </button>
        ))}
      </div>

      {focus && (
        <div className="grid gap-5 @4xl:grid-cols-[minmax(0,1.6fr)_minmax(18rem,1fr)]">
          <section
            aria-label="Pick up where you left off"
            className="grid overflow-hidden rounded-[20px] border border-border bg-[linear-gradient(110deg,white,var(--seashell))] shadow-elevation @xl:grid-cols-[60%_40%]"
          >
            <div className="grid content-center gap-2 p-6 @4xl:p-7">
              <p className="text-[11px] font-semibold tracking-[0.14em] text-rusty-spice uppercase">{campaignStates[campaignState(focus)]}</p>
              <h2 className="text-[clamp(1.5rem,2.5cqw,2rem)] leading-tight font-semibold tracking-tight break-words">{focus.name}</h2>
              <p className="text-sm text-muted-foreground">{focus.product_name}</p>
              <div className="mt-4 flex flex-wrap items-center gap-4">
                {step?.href && (
                  <Button asChild className="rounded-full">
                    <Link href={step.href}>
                      {step.label}
                      <ArrowIcon />
                    </Link>
                  </Button>
                )}
                <button type="button" onClick={() => showDetails(focus.id)} className="text-sm font-medium text-rusty-spice hover:underline">
                  View details
                </button>
              </div>
            </div>
            <div className="relative order-first h-40 @xl:order-none @xl:h-auto @xl:min-h-56">
              <Image src={category === "Clothing" ? "/sample/editorial.webp" : `/landing/${art.image}.webp`} alt="" fill sizes="(min-width: 1024px) 25vw, 100vw" className="object-cover" style={{ objectPosition: category === "Clothing" ? "center 12%" : art.position }} priority />
              <span className="absolute right-3 bottom-3 rounded-full bg-white/90 px-3 py-1.5 text-xs font-medium">Example · {category}</span>
            </div>
          </section>

          <section aria-labelledby="up-next-title" className={cn(card, "grid content-start gap-3 p-5")}>
            <div className="flex items-center justify-between gap-3">
              <h2 id="up-next-title" className="text-lg font-semibold tracking-tight">
                Up next
              </h2>
              <Link href="/occasions" className="text-sm font-medium text-rusty-spice hover:underline">
                Calendar →
              </Link>
            </div>
            <p className="border-t border-border pt-3 text-sm text-muted-foreground">Scheduled posts will appear here once you approve a posting plan.</p>
          </section>
        </div>
      )}

      <section aria-labelledby="library-title" className={cn(card, "@container px-4 pb-2 sm:px-5")}>
        <div className="flex flex-wrap items-center justify-between gap-4 py-5">
          <div className="grid gap-0.5">
            <h2 id="library-title" className="text-lg font-semibold tracking-tight">
              Campaign library
            </h2>
            <p aria-live="polite" className="text-sm text-muted-foreground">
              {shown.length} of {campaigns.length} {campaigns.length === 1 ? "campaign" : "campaigns"}
            </p>
          </div>
          <div className="flex w-full flex-wrap gap-2 @2xl:w-auto @2xl:flex-nowrap">
            <div className="relative w-full @2xl:w-64">
              <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input type="search" aria-label="Search campaigns or products" placeholder="Search campaigns or products" ref={search} defaultValue={query} onChange={(e) => filter({ q: e.target.value })} className="pl-9" />
            </div>
            <NativeSelect aria-label="Filter by status" value={status} onChange={(e) => filter({ status: e.target.value })} className="@2xl:w-44">
              <NativeSelectOption value="all">All campaigns</NativeSelectOption>
              {options.map((s) => (
                <NativeSelectOption key={s} value={s}>
                  {campaignStates[s]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        </div>

        {shown.length ? (
          <>
            <div aria-hidden="true" className={cn("hidden gap-4 rounded-xl bg-bright-snow px-3 py-3 text-[11px] font-semibold tracking-[0.065em] text-muted-foreground uppercase @3xl:grid", columns)}>
              <span>Campaign</span>
              <span>Status</span>
              <span>Objective</span>
              <span>Updated</span>
              <span className="text-right">Next step</span>
            </div>
            <ul aria-label="Campaigns">
              {shown.map((campaign) => {
                const next = nextStep(campaign);
                return (
                  <li key={campaign.id} className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-t border-border px-3 py-3.5 text-sm first:border-t-0", columns)}>
                    <div className="flex min-w-0 items-center gap-3">
                      <span aria-hidden="true" className="grid h-13 w-11 shrink-0 place-items-center rounded-lg bg-seashell text-rusty-spice">
                        <HangerIcon className="size-5" />
                      </span>
                      <div className="min-w-0">
                        <Link href={next.href ?? `/campaigns/${campaign.id}`} className="block font-semibold break-words hover:underline @3xl:truncate" title={campaign.name}>
                          {campaign.name}
                        </Link>
                        <span className="block text-xs break-words text-muted-foreground @3xl:truncate">{campaign.product_name}</span>
                      </div>
                    </div>
                    <StateBadge state={campaignState(campaign)} />
                    <span className="hidden text-muted-foreground @3xl:block">{objectiveLabels[campaign.objective] ?? campaign.objective}</span>
                    <time dateTime={campaign.updated_at} className="hidden text-muted-foreground tabular-nums @3xl:block">
                      {formatDay(campaign.updated_at)}
                    </time>
                    <div className="col-span-2 flex items-center justify-between gap-3 @3xl:col-span-1 @3xl:justify-end">
                      {next.href ? (
                        <Link href={next.href} className="text-[13px] font-medium whitespace-nowrap text-rusty-spice hover:underline">
                          {next.label}
                        </Link>
                      ) : (
                        <span className="text-[13px] text-muted-foreground">{next.label}</span>
                      )}
                      <RowMenu id={campaign.id} name={campaign.name} onShowDetails={() => showDetails(campaign.id)} openHref={`/campaigns/${campaign.id}`} next={next} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <div className="grid justify-items-center gap-3 border-t border-border py-11 text-center">
            {campaigns.length ? (
              <>
                <p className="font-semibold">No matching campaigns</p>
                <Button variant="outline" size="sm" onClick={() => filter({ status: "all", q: "" })}>
                  Clear filters
                </Button>
              </>
            ) : (
              <>
                <p className="font-semibold">{canCreate ? "Create your first campaign" : "No campaigns yet"}</p>
                {canCreate && (
                  <Button asChild size="sm">
                    <Link href="/campaigns/new">
                      <PlusIcon />
                      Start a brief
                    </Link>
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
