"use client";

import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, use, useEffect, useMemo, useRef, useState } from "react";
import type { Category } from "@/features/overview/categories";
import { formatMoney } from "@/features/shared/format";
import type { components } from "@/server/api-schema";
import { useCampaignLocals, type CampaignLocal } from "./campaign-local";
import { ManageDialog } from "./manage-dialog";
import type { PlanDates } from "./load";
import { samplePhoto } from "./sample-photo";
import { campaignState, campaignStates, nextStep, type CampaignState } from "./stages";

export type Campaign = components["schemas"]["CampaignSummary"];
type Plans = Promise<Record<string, PlanDates>>;

/** The counts above the list; each one filters it. */
const metrics: [status: "all" | CampaignState, label: string][] = [
  ["all", "All campaigns"],
  ["live", "Live"],
  ["approval", "Needs approval"],
  ["draft", "In progress"],
];

const shortDay = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const pkr = (amount: number) => formatMoney(amount * 100, "PKR");

export function addDays(iso: string, days: number): string {
  const day = new Date(`${iso}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

/** A schedule kept in this browser says more than the API, which has no publishing yet. */
function stateOf(campaign: Campaign, local: CampaignLocal): CampaignState {
  const planned = local.schedule?.status;
  if (planned === "Scheduled") return "scheduled";
  if (planned === "Paused") return "paused";
  if (planned === "Ended") return "ended";
  return campaignState(campaign);
}

function stepOf(campaign: Campaign, local: CampaignLocal) {
  return local.schedule && local.schedule.status !== "Draft" ? { label: "View calendar", href: `/campaigns/${campaign.id}/publish` } : nextStep(campaign);
}

/** The campaign to pick up: one waiting for approval, then one in progress, then a live one. */
function focusOf<T extends { state: CampaignState }>(items: T[]): T | undefined {
  for (const state of ["approval", "draft", "live"] as const) {
    const found = items.find((item) => item.state === state);
    if (found) return found;
  }
  return items[0];
}

/** Dates or budget of a row: the schedule or brief kept here, else the newest plan. */
function Planned({ id, local, plans, show }: { id: string; local: CampaignLocal; plans: Plans; show: "dates" | "budget" }) {
  const plan = use(plans)[id];
  const { schedule, brief } = local;
  if (show === "dates") {
    const days = Number(brief?.days) || 0;
    const range = schedule
      ? [schedule.start, schedule.end]
      : plan
        ? [plan.starts_on, plan.ends_on]
        : brief?.starts_on && days
          ? [brief.starts_on, addDays(brief.starts_on, days - 1)]
          : null;
    return range ? `${shortDay(range[0])} – ${shortDay(range[1])}` : "Not scheduled";
  }
  if (schedule) return pkr(schedule.total);
  if (plan) return formatMoney(plan.total_minor, plan.currency);
  const amount = Number(brief?.budget) || 0;
  if (!amount) return "—";
  return pkr(brief?.budget_kind === "lifetime" ? amount : amount * (Number(brief?.days) || 1));
}

function Photo({ product, category, index, big }: { product: string; category: Category; index: number; big?: boolean }) {
  const { src, wide } = samplePhoto(product, category, index);
  return <Image src={src} alt="" title="Example photo" width={big ? 640 : 132} height={big ? 800 : 162} priority={big} className={wide ? "wide" : undefined} />;
}

export function CampaignList({ campaigns, canCreate, category, plans }: { campaigns: Campaign[]; canCreate: boolean; category: Category; plans: Plans }) {
  const params = useSearchParams();
  const asked = params.get("status") ?? "all";
  // Anything else typed into the address shows everything.
  const status = Object.hasOwn(campaignStates, asked) ? (asked as CampaignState) : "all";
  const query = params.get("q") ?? "";
  const [managed, setManaged] = useState<string | null>(null);

  const ids = useMemo(() => campaigns.map((c) => c.id), [campaigns]);
  const locals = useCampaignLocals(ids);
  const hidden = campaigns.filter((c) => locals[c.id]?.hidden);
  const [showHidden, setShowHidden] = useState(false);
  const items = campaigns
    .filter((c) => showHidden || !locals[c.id]?.hidden)
    .map((campaign, index) => {
      const local = locals[campaign.id] ?? {};
      return { campaign, local, index, state: stateOf(campaign, local), next: stepOf(campaign, local) };
    });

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

  // The search box keeps its own text: the address updates a moment later, and writing that back would move
  // the cursor. It takes the address's text only when something else changed it, such as Clear filters.
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (search.current && search.current !== document.activeElement) search.current.value = query;
  }, [query]);

  const needle = query.trim().toLowerCase();
  const shown = items.filter(({ campaign: c, state }) => (status === "all" || state === status) && `${c.name} ${c.product_name}`.toLowerCase().includes(needle));
  const focus = focusOf(items);
  const upcoming = items
    .flatMap(({ campaign, local }) => (local.schedule?.status === "Scheduled" ? local.schedule.posts.filter((post) => post.state === "Scheduled").map((post) => ({ post, campaign })) : []))
    .sort((a, b) => (a.post.date + a.post.time).localeCompare(b.post.date + b.post.time))
    .slice(0, 3);
  // "Needs attention" is offered only when a campaign is in that state.
  const options = (Object.keys(campaignStates) as CampaignState[]).filter((s) => s !== "problem" || s === status || items.some((item) => item.state === s));
  const open = items.find((item) => item.campaign.id === managed);

  return (
    <>
      <div role="group" aria-label="Campaign counts" className="cm-metrics">
        {metrics.map(([value, label]) => (
          <button key={value} type="button" aria-pressed={status === value} onClick={() => filter({ status: value })} className="cm-metric">
            <p>{label}</p>
            <strong>{value === "all" ? items.length : items.filter((item) => item.state === value).length}</strong>
          </button>
        ))}
      </div>

      {focus && (
        <div className="cm-feature">
          <section aria-label="Pick up where you left off" className="cm-hero">
            <div className="cm-focus">
              <small>{campaignStates[focus.state]}</small>
              <h2>{focus.campaign.name}</h2>
              <p>{focus.campaign.product_name}</p>
              <div className="cm-actions">
                <Link href={focus.next.href} className="cm-primary">
                  {focus.next.label} →
                </Link>
                <button type="button" onClick={() => setManaged(focus.campaign.id)} className="cm-link">
                  Manage
                </button>
              </div>
            </div>
            <Photo product={focus.campaign.product_name} category={category} index={0} big />
          </section>

          <section aria-labelledby="up-next-title" className="cm-agenda">
            <div className="cm-title">
              <h2 id="up-next-title">Up next</h2>
              <Link href="/occasions" className="cm-link">
                Calendar →
              </Link>
            </div>
            {upcoming.map(({ post, campaign }) => (
              <Link key={campaign.id + post.id} href={`/campaigns/${campaign.id}/publish`} className="cm-slot">
                <div>
                  <strong>{campaign.name}</strong>
                  <p>{post.platform}</p>
                </div>
                <span>
                  {shortDay(post.date)} · {post.time}
                </span>
              </Link>
            ))}
            {!upcoming.length && <p>Scheduled posts will appear here once you approve a posting plan.</p>}
          </section>
        </div>
      )}

      <section aria-labelledby="library-title" className="cm-panel">
        <div className="cm-toolbar">
          <div>
            <h2 id="library-title">Campaign library</h2>
            <p>
              <span role="status">
                {shown.length} of {items.length} {items.length === 1 ? "campaign" : "campaigns"}
              </span>
              {hidden.length > 0 && (
                <>
                  {" · "}
                  <button type="button" className="cm-link" onClick={() => setShowHidden(!showHidden)}>
                    {showHidden ? "Hide deleted" : `Show ${hidden.length} deleted`}
                  </button>
                </>
              )}
            </p>
          </div>
          <div className="cm-filters">
            <input type="search" aria-label="Search campaigns or products" placeholder="Search campaigns or products" ref={search} defaultValue={query} onChange={(e) => filter({ q: e.target.value })} />
            <select aria-label="Filter by status" value={status} onChange={(e) => filter({ status: e.target.value })}>
              <option value="all">All campaigns</option>
              {options.map((s) => (
                <option key={s} value={s}>
                  {campaignStates[s]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {shown.length ? (
          <>
            <div aria-hidden="true" className="cm-row cm-labels">
              {["Campaign", "Status", "Dates", "Budget", "Actions"].map((label) => (
                <small key={label}>{label}</small>
              ))}
            </div>
            <ul aria-label="Campaigns">
              {shown.map(({ campaign, local, index, state, next }) => (
                <li key={campaign.id} className="cm-row">
                  <div className="cm-info">
                    <Photo product={campaign.product_name} category={category} index={index} />
                    <div>
                      <Link href={next.href} className="cm-name" title={campaign.name}>
                        {campaign.name}
                      </Link>
                      <p>{campaign.product_name}</p>
                    </div>
                  </div>
                  <span className={`cm-badge cm-${state}`}>{campaignStates[state]}</span>
                  <div className="cm-date">
                    <small>Dates</small>
                    <Suspense fallback="…">
                      <Planned id={campaign.id} local={local} plans={plans} show="dates" />
                    </Suspense>
                  </div>
                  <div className="cm-budget">
                    <small>Budget</small>
                    <Suspense fallback="…">
                      <Planned id={campaign.id} local={local} plans={plans} show="budget" />
                    </Suspense>
                  </div>
                  <div className="cm-actions">
                    <Link href={next.href} className="cm-link">
                      {next.label}
                    </Link>
                    <button type="button" className="cm-more" aria-label={`Manage ${campaign.name}`} aria-haspopup="dialog" data-campaign-menu={campaign.id} onClick={() => setManaged(campaign.id)}>
                      •••
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <div className="cm-empty">
            {items.length ? (
              <>
                <h2>No matching campaigns</h2>
                <button type="button" className="cm-link" onClick={() => filter({ status: "all", q: "" })}>
                  Clear filters
                </button>
              </>
            ) : (
              <>
                <h2>{canCreate ? "Create your first campaign" : "No campaigns yet"}</h2>
                {canCreate && (
                  <Link href="/campaigns/new" className="cm-link">
                    Start a brief →
                  </Link>
                )}
              </>
            )}
          </div>
        )}
      </section>

      {open && <ManageDialog campaign={open.campaign} state={open.state} next={open.next} canEdit={canCreate} onShowDetails={() => filter({ campaign: open.campaign.id })} onClose={() => setManaged(null)} />}
    </>
  );
}
