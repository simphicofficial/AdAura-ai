import Link from "next/link";
import { HangerIllustration, StageChip, stageFamily, stageStyle, type StageFamily } from "@/components/app/sunny";
import { PlusIcon, SearchIcon } from "@/components/icons";
import { ActiveFilter, RowAction, TableCard, TableFoot, TableTitleBar, TableToolbar, ToolbarSearch, ViewTabs, tableClass, tdClass, thClass, trClass, linkButtonClass } from "@/components/ds/table";
import { Button } from "@/components/ui/button";
import { formatDay } from "@/features/shared/format";
import { cn } from "@/lib/utils";
import type { components } from "@/server/api-schema";
import { deskHref, deskTabs, nextStep, statusLabel, type DeskTab } from "./stages";
import { RowMenu, StageFilterMenu } from "./table-menus";

type Summary = components["schemas"]["CampaignSummary"];

type Props = {
  campaigns: Summary[];
  /** True when the business has no campaigns at all, as opposed to none matching the filters. */
  noneYet: boolean;
  tab: DeskTab;
  query: string;
  stage?: StageFamily;
  selected?: string;
  canCreate: boolean;
  nextCursor: string | null;
  /** Counts over every loaded campaign, for the saved views and the stage filter. */
  counts: { total: number; review: number; byStage: Record<StageFamily, number> };
};

const objectiveLabel = (objective: string) => objective.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export const stageOrder: StageFamily[] = ["brief", "approval", "creative", "live"];

const statusDot: Record<string, string> = {
  draft: "bg-control-border",
  review: "bg-chart-2",
  submitting: "bg-chart-3",
  submitted: "bg-chart-3",
  platform_review: "bg-chart-3",
  scheduled: "bg-chart-3",
  active: "bg-mint",
  paused: "bg-control-border",
  completed: "bg-ink-2",
  rejected: "bg-rose",
  failed: "bg-rose",
};

/**
 * Campaigns at a glance (FR-092), built from the design system's table kit: saved views, search and a stage
 * filter, a fixed-layout table whose cells never wrap, a quiet next-step link and a "more" menu per row.
 */
export function CampaignTable({ campaigns, noneYet, tab, query, stage, selected, canCreate, nextCursor, counts, className }: Props & { className?: string }) {
  const views = deskTabs.map((item) => ({
    key: item.id,
    label: item.label,
    href: deskHref({ tab: item.id, q: query, stage }),
    current: item.id === tab,
    count: item.id === "review" ? counts.review : undefined,
  }));
  const filtered = Boolean(query || stage);

  return (
    <TableCard role="region" aria-labelledby="register-title" className={className}>
      <TableTitleBar title="Campaigns" titleId="register-title" count={counts.total} views={<ViewTabs label="Campaign views" items={views} />} />
      <TableToolbar>
        <ToolbarSearch action="/desk" id="campaign-search" label="Search campaigns" placeholder="Search by name or product" defaultValue={query} keep={{ tab: tab !== "all" ? tab : undefined, stage }} />
        {stage ? (
          <ActiveFilter label="Stage" value={stageStyle(stage).label} removeHref={deskHref({ tab, q: query })} />
        ) : (
          <StageFilterMenu options={stageOrder.map((family) => ({ family, count: counts.byStage[family], href: deskHref({ tab, q: query, stage: family }) }))} />
        )}
        {filtered && (
          <Link href={deskHref({ tab })} scroll={false} className={linkButtonClass}>
            Clear all
          </Link>
        )}
      </TableToolbar>

      {noneYet ? (
        <div className="grid flex-1 place-items-center border-t border-line-soft px-6 py-14 text-center">
          <div className="grid justify-items-center gap-2">
            <HangerIllustration className="size-16" />
            <p className="mt-2 text-[15px] font-extrabold">No campaigns yet.</p>
            <p className="max-w-[300px] text-[13px] text-muted-foreground">Start with a product: AdAura plans the rest.</p>
            {canCreate && (
              <Button asChild size="sm" className="mt-2">
                <Link href="/campaigns/new">
                  <PlusIcon />
                  Create campaign
                </Link>
              </Button>
            )}
          </div>
        </div>
      ) : campaigns.length === 0 ? (
        <div className="grid place-items-center border-t border-line-soft px-6 py-14 text-center">
          <div className="grid justify-items-center gap-2">
            <span className="grid size-14 place-items-center rounded-full bg-surface-muted text-ink-2" aria-hidden="true">
              <SearchIcon className="size-5" />
            </span>
            <p className="mt-1 text-[15px] font-extrabold">No campaigns match these filters.</p>
            <Button asChild variant="outline" size="sm" className="mt-1">
              <Link href="/desk">Clear filters</Link>
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="relative min-w-0 overflow-x-auto">
            <table aria-label="Campaigns" className={cn(tableClass, "min-w-[34rem]")}>
              <thead>
                <tr>
                  <th scope="col" className={thClass}>Campaign</th>
                  <th scope="col" className={cn(thClass, "w-[10.25rem]")}>Stage</th>
                  <th scope="col" className={cn(thClass, "hidden w-[7.5rem] @3xl/table:table-cell")}>Status</th>
                  <th scope="col" className={cn(thClass, "hidden w-[7.5rem] @5xl/table:table-cell")}>Objective</th>
                  <th scope="col" className={cn(thClass, "hidden w-[7.5rem] @4xl/table:table-cell")}>Updated</th>
                  <th scope="col" className={cn(thClass, "w-[13.5rem] text-right")}>Next step</th>
                  <th scope="col" className={cn(thClass, "w-[52px]")}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((campaign) => {
                  const next = nextStep(campaign);
                  const family = stageFamily(campaign.stage);
                  const style = stageStyle(family);
                  const current = campaign.id === selected;
                  const detailsHref = deskHref({ tab, q: query, stage, campaign: campaign.id });
                  return (
                    <tr key={campaign.id} aria-current={current ? "true" : undefined} className={trClass}>
                      <td className={tdClass}>
                        <div className="flex min-w-0 items-center gap-3">
                          <span className={cn("grid size-8 shrink-0 place-items-center rounded-md text-xs font-extrabold", style.tint, style.ink)} aria-hidden="true">
                            {campaign.product_name.slice(0, 1).toUpperCase()}
                          </span>
                          <div className="min-w-0">
                            <Link className="block truncate font-bold text-foreground hover:underline" href={detailsHref} scroll={false} title={campaign.name}>
                              {campaign.name}
                            </Link>
                            <span className="block truncate text-xs leading-4 text-muted-foreground" title={`${campaign.product_name} · Facebook Feed`}>
                              {campaign.product_name} · Facebook Feed
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className={tdClass}>
                        <StageChip family={family} />
                      </td>
                      <td className={cn(tdClass, "hidden @3xl/table:table-cell")}>
                        <span className="inline-flex max-w-full items-center gap-2 font-semibold text-ink-2">
                          <span className={cn("size-2 shrink-0 rounded-full", statusDot[campaign.status] ?? "bg-control-border")} aria-hidden="true" />
                          <span className="truncate">{statusLabel(campaign.status)}</span>
                        </span>
                      </td>
                      <td className={cn(tdClass, "hidden font-semibold text-ink-2 @5xl/table:table-cell")}>{objectiveLabel(campaign.objective)}</td>
                      <td className={cn(tdClass, "hidden text-ink-2 tabular-nums @4xl/table:table-cell")}>
                        <time dateTime={campaign.updated_at}>{formatDay(campaign.updated_at)}</time>
                      </td>
                      <td className={cn(tdClass, "text-right")}>
                        {next.href ? <RowAction href={next.href}>{next.label}</RowAction> : <span className="text-muted-foreground">{next.label}</span>}
                      </td>
                      <td className={cn(tdClass, "pr-3 text-right last:pr-3")}>
                        <RowMenu name={campaign.name} detailsHref={detailsHref} openHref={`/campaigns/${campaign.id}`} next={next} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <TableFoot
            end={
              nextCursor ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={`/desk?cursor=${encodeURIComponent(nextCursor)}`}>Load more</Link>
                </Button>
              ) : undefined
            }
          >
            Showing {campaigns.length} {campaigns.length === 1 ? "campaign" : "campaigns"}
            {filtered && <span> of {counts.total}</span>}
          </TableFoot>
        </>
      )}
    </TableCard>
  );
}
