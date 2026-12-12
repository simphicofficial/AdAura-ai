import { HangerIllustration, StageChip, stageFamily, stageStyle } from "@/components/app/sunny";
import { ArrowIcon, PlusIcon, SearchIcon } from "@/components/icons";
import Link from "next/link";
import { SectionTitle } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { LinkPending } from "@/components/app/link-pending";
import type { components } from "@/server/api-schema";
import { deskHref, deskTabs, nextStep, statusLabel, type DeskTab } from "./stages";

type Summary = components["schemas"]["CampaignSummary"];

type Props = {
  campaigns: Summary[];
  /** True when the business has no campaigns at all, as opposed to none matching the filters. */
  noneYet: boolean;
  tab: DeskTab;
  query: string;
  selected?: string;
  canCreate: boolean;
  nextCursor: string | null;
};

/** Campaigns at a glance (FR-092): tabs, search and one row per campaign with its next step. */
export function CampaignTable({ campaigns, noneYet, tab, query, selected, canCreate, nextCursor, className }: Props & { className?: string }) {
  return (
    <Card role="region" aria-labelledby="register-title" className={cn("@container/table min-w-0 gap-0 pb-0", className)}>
      <CardHeader className="flex flex-wrap items-center justify-between gap-3 pb-4">
        <div>
          <SectionTitle id="register-title">Campaigns at a glance</SectionTitle>
        </div>
        <form method="get" action="/desk" role="search" className="relative w-full sm:w-64">
          {tab !== "all" && <input type="hidden" name="tab" value={tab} />}
          <label htmlFor="campaign-search" className="sr-only">
            Search campaigns
          </label>
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input id="campaign-search" type="search" name="q" defaultValue={query} placeholder="Search campaigns…" className="h-10 pl-10" />
        </form>
      </CardHeader>
      <nav aria-label="Campaign filters" className="mx-(--card-spacing) mb-4 flex w-fit max-w-[calc(100%-2*var(--card-spacing))] flex-wrap gap-1 rounded-xl border border-border bg-muted p-1">
        {deskTabs.map((item) => {
          const current = item.id === tab;
          return (
            <Link
              key={item.id}
              href={deskHref({ tab: item.id, q: query })}
              aria-current={current ? "page" : undefined}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors",
                current ? "bg-card text-foreground shadow-[0_1px_3px_rgb(29_27_31/0.1)]" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {item.label}
              <LinkPending />
            </Link>
          );
        })}
      </nav>

      {noneYet ? (
        <Empty className="flex-1 py-12">
          <EmptyHeader>
            <EmptyMedia>
              <HangerIllustration className="size-16" />
            </EmptyMedia>
            <EmptyDescription className="text-base font-bold text-foreground">No campaigns yet.</EmptyDescription>
            <EmptyDescription>Start with a product: AdAura plans the rest.</EmptyDescription>
          </EmptyHeader>
          {canCreate && (
            <EmptyContent>
              <Button asChild>
                <Link href="/campaigns/new">
                  <PlusIcon />
                  Create campaign
                </Link>
              </Button>
            </EmptyContent>
          )}
        </Empty>
      ) : campaigns.length === 0 ? (
        <Empty className="py-12">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchIcon />
            </EmptyMedia>
            <EmptyDescription className="text-base text-foreground">No campaigns match these filters.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button asChild variant="outline">
              <Link href="/desk">Clear filters</Link>
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <>
          <Table aria-label="Campaigns">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Campaign</TableHead>
                <TableHead>Stage</TableHead>
                <TableHead className="hidden @3xl/table:table-cell">Placement</TableHead>
                <TableHead className="text-right">Next step</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {campaigns.map((campaign) => {
                const next = nextStep(campaign);
                const current = campaign.id === selected;
                return (
                  <TableRow
                    key={campaign.id}
                    aria-current={current ? "true" : undefined}
                    data-state={current ? "selected" : undefined}
                  >
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <span
                          className={cn("grid size-10 shrink-0 place-items-center rounded-xl text-sm font-extrabold", stageStyle(stageFamily(campaign.stage)).tint, stageStyle(stageFamily(campaign.stage)).ink)}
                          aria-hidden="true"
                        >
                          {campaign.product_name.slice(0, 1).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <Link
                            className="flex items-center gap-1.5 font-bold text-foreground hover:underline"
                            href={deskHref({ tab, q: query, campaign: campaign.id })}
                            scroll={false}
                          >
                            {campaign.name}
                            <LinkPending />
                          </Link>
                          <span className="text-xs text-muted-foreground">{campaign.product_name}</span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        <StageChip family={stageFamily(campaign.stage)} />
                        <span className="text-xs text-muted-foreground">{statusLabel(campaign.status)}</span>
                      </div>
                    </TableCell>
                    <TableCell className="hidden @3xl/table:table-cell">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-bold text-muted-foreground">
                        <span className="size-1.5 rounded-full bg-chart-1" aria-hidden="true" />
                        Facebook Feed
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      {next.href ? (
                        <Link className="inline-flex items-center gap-1 font-bold text-foreground hover:underline" href={next.href}>
                          {next.label}
                          <ArrowIcon className="size-4" />
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">{next.label}</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <CardContent className="border-t py-3 text-sm text-muted-foreground">
            <p>
              Showing {campaigns.length} {campaigns.length === 1 ? "campaign" : "campaigns"}
              {nextCursor && (
                <>
                  {" · "}
                  <Link className="font-bold text-foreground underline-offset-2 hover:underline" href={`/desk?cursor=${encodeURIComponent(nextCursor)}`}>
                    Load more
                  </Link>
                </>
              )}
            </p>
          </CardContent>
        </>
      )}
    </Card>
  );
}
