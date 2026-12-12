"use client";

import { format as formatDate } from "date-fns";
import { CalendarRange, Download, RefreshCw, Table2, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useMemo, useState } from "react";
import type { DateRange } from "react-day-picker";
import { FormMessage } from "@/components/app/page";
import { AutoGrid, DeltaPill, SectionCard, StatCard, type Delta } from "@/components/app/surface";
import { IconTile } from "@/components/app/sunny";
import { BudgetIcon, ChartIcon, CheckIcon, ObjectiveIcon, SparkleIcon, TimingIcon, VisualsIcon, WarningIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { CostTag } from "@/features/preview/preview-notice";
import { budgetProposal, rates } from "@/features/preview/sample";
import { cn } from "@/lib/utils";
import { AdBars, metricMeta, Sparkline, TrendChart, WeekdayChart, type MetricKey, type TrendPoint } from "./charts";
import { ads, allDates, campaigns, daily, daysBetween, LAST_DAY, plannedDailySpend, rates as rateOf, shiftDay, sum, type Totals } from "./data";

const pkr = (n: number) => `PKR ${n.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
const fmtDay = (iso: string) => formatDate(new Date(`${iso}T00:00:00`), "d MMM");
const presets = [
  { id: "7", label: "7D", days: 7 },
  { id: "14", label: "14D", days: 14 },
  { id: "30", label: "30D", days: 30 },
  { id: "90", label: "90D", days: 90 },
] as const;

function change(current: number, previous: number, higherIsGood: boolean | undefined): Delta | undefined {
  if (!previous) return undefined;
  const pct = ((current - previous) / previous) * 100;
  const direction = Math.abs(pct) < 0.5 ? "flat" : pct > 0 ? "up" : "down";
  return {
    label: `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`,
    direction,
    good: higherIsGood === undefined ? undefined : direction === "flat" ? undefined : (pct > 0) === higherIsGood,
  };
}

/** The filter bar: one date range for every card, a previous-period comparison and a campaign filter. */
function Filters({
  preset,
  range,
  compare,
  campaign,
  onPreset,
  onRange,
  onCompare,
  onCampaign,
  stale,
}: {
  preset: string;
  range: { from: string; to: string };
  compare: boolean;
  campaign: string;
  onPreset: (id: string) => void;
  onRange: (r: { from: string; to: string }) => void;
  onCompare: (on: boolean) => void;
  onCampaign: (id: string) => void;
  stale: boolean;
}) {
  const [draft, setDraft] = useState<DateRange | undefined>();
  const [open, setOpen] = useState(false);
  const first = allDates[0];
  return (
    <section
      aria-label="Filters"
      className="sticky top-[calc(var(--header-height)+0.25rem)] z-10 flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card/95 p-3 shadow-card backdrop-blur"
    >
      <ToggleGroup
        type="single"
        value={preset}
        onValueChange={(v) => v && onPreset(v)}
        aria-label="Date range"
        className="rounded-xl border border-border bg-muted p-1"
      >
        {presets.map((p) => (
          <ToggleGroupItem key={p.id} value={p.id} aria-label={`Last ${p.days} days`} className="h-9 rounded-lg px-3 text-xs font-bold data-[state=on]:bg-card data-[state=on]:shadow-xs">
            {p.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setDraft({ from: new Date(`${range.from}T00:00:00`), to: new Date(`${range.to}T00:00:00`) });
        }}
      >
        <PopoverTrigger asChild>
          <Button variant={preset === "custom" ? "default" : "outline"} size="sm" className="h-11">
            <CalendarRange />
            {fmtDay(range.from)} – {fmtDay(range.to)}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto rounded-2xl p-3 shadow-pop">
          <Calendar
            mode="range"
            numberOfMonths={2}
            defaultMonth={new Date(`${shiftDay(range.to, -30)}T00:00:00`)}
            selected={draft}
            onSelect={setDraft}
            disabled={{ before: new Date(`${first}T00:00:00`), after: new Date(`${LAST_DAY}T00:00:00`) }}
          />
          <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
            <span className="text-xs text-muted-foreground">Data runs to {fmtDay(LAST_DAY)}.</span>
            <Button
              size="sm"
              disabled={!draft?.from || !draft?.to}
              onClick={() => {
                if (!draft?.from || !draft.to) return;
                onRange({ from: formatDate(draft.from, "yyyy-MM-dd"), to: formatDate(draft.to, "yyyy-MM-dd") });
                setOpen(false);
              }}
            >
              <CheckIcon strokeWidth={2.4} />
              Apply range
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      <div className="flex items-center gap-2.5 rounded-xl border border-border px-3 py-2">
        <Switch id="compare" checked={compare} onCheckedChange={onCompare} />
        <Label htmlFor="compare" className="text-sm font-bold">
          Compare with previous period
        </Label>
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-3">
        <label htmlFor="campaign-filter" className="sr-only">
          Campaign
        </label>
        <NativeSelect id="campaign-filter" value={campaign} onChange={(e) => onCampaign(e.target.value)} className="w-56">
          {campaigns.map((c) => (
            <NativeSelectOption key={c.id} value={c.id}>
              {c.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <span className={cn("inline-flex items-center gap-1.5 text-xs font-semibold", stale ? "text-danger" : "text-muted-foreground")}>
          <RefreshCw className="size-3.5" aria-hidden="true" />
          {stale ? "Last retrieved 9 Dec, 22:10" : "Updated today, 13:45"}
        </span>
      </div>
    </section>
  );
}

const kpiDefs: { key: keyof Totals | "ctr" | "cpc"; label: string; icon: typeof ChartIcon; good?: boolean; format: (n: number) => string }[] = [
  { key: "impressions", label: "Impressions", icon: VisualsIcon, good: true, format: (n) => Math.round(n).toLocaleString("en") },
  { key: "reach", label: "Reach", icon: ObjectiveIcon, good: true, format: (n) => Math.round(n).toLocaleString("en") },
  { key: "clicks", label: "Link clicks", icon: ChartIcon, good: true, format: (n) => Math.round(n).toLocaleString("en") },
  { key: "ctr", label: "CTR", icon: SparkleIcon, good: true, format: (n) => `${n.toFixed(2)}%` },
  { key: "cpc", label: "Cost per click", icon: BudgetIcon, good: false, format: (n) => pkr(Math.round(n * 100) / 100) },
  { key: "spend", label: "Ad spend", icon: TimingIcon, format: (n) => pkr(Math.round(n)) },
];

function value(t: Totals, key: (typeof kpiDefs)[number]["key"]) {
  if (key === "ctr") return rateOf(t).ctr;
  if (key === "cpc") return rateOf(t).cpc;
  return t[key];
}

/** Derived metrics with their formulas shown, so nobody has to trust an unexplained number (FR-104). */
function Derived({ totals }: { totals: Totals }) {
  const r = rateOf(totals);
  const rows = [
    { label: "CTR", value: `${r.ctr.toFixed(2)}%`, formula: `clicks ÷ impressions = ${totals.clicks.toLocaleString()} ÷ ${totals.impressions.toLocaleString()}` },
    { label: "CPC", value: pkr(+r.cpc.toFixed(2)), formula: `spend ÷ clicks = ${totals.spend.toLocaleString()} ÷ ${totals.clicks.toLocaleString()}` },
    { label: "CPM", value: pkr(+r.cpm.toFixed(0)), formula: "spend ÷ impressions × 1,000" },
    { label: "Frequency", value: `${r.frequency.toFixed(2)}×`, formula: "impressions ÷ reach (daily reach summed)" },
  ];
  return (
    <ul className="grid gap-2.5">
      {rows.map((row) => (
        <li key={row.label} className="grid gap-0.5 rounded-xl border border-border bg-muted/70 p-3.5">
          <span className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-bold">{row.label}</span>
            <span className="text-lg font-extrabold tabular-nums">{row.value}</span>
          </span>
          <span className="text-xs text-muted-foreground">{row.formula}</span>
        </li>
      ))}
    </ul>
  );
}

/** The scenario estimator: the user's own units, price and margin beside actual spend (FR-108). Not a forecast. */
function Estimator({ actualSpend }: { actualSpend: number }) {
  const [units, setUnits] = useState(24);
  const [price, setPrice] = useState(8500);
  const [margin, setMargin] = useState(35);
  const spend = actualSpend;
  const revenue = units * price;
  const roas = spend ? revenue / spend : 0;
  const contribution = revenue * (margin / 100) - spend;
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr))]">
        {[
          { id: "units", label: "Orders you think came from ads", value: units, set: setUnits },
          { id: "price", label: "Average price (PKR)", value: price, set: setPrice },
          { id: "margin", label: "Margin (%)", value: margin, set: setMargin },
        ].map((f) => (
          <label key={f.id} className="grid gap-1.5 text-sm font-bold">
            {f.label}
            <Input type="number" min={0} value={f.value} onChange={(e) => f.set(Number(e.target.value) || 0)} />
          </label>
        ))}
      </div>
      <dl className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr))]" aria-live="polite">
        <div className="rounded-xl border border-border bg-muted/70 p-3.5">
          <dt className="text-sm font-bold">Estimated ROAS</dt>
          <dd className="text-2xl font-extrabold tabular-nums">{roas.toFixed(2)}×</dd>
          <dd className="text-xs text-muted-foreground">
            orders × price ÷ actual spend = {revenue.toLocaleString()} ÷ {spend.toLocaleString()}
          </dd>
        </div>
        <div className="rounded-xl border border-border bg-muted/70 p-3.5">
          <dt className="text-sm font-bold">Estimated contribution</dt>
          <dd className={cn("text-2xl font-extrabold tabular-nums", contribution < 0 && "text-danger")}>{pkr(Math.round(contribution))}</dd>
          <dd className="text-xs text-muted-foreground">orders × price × margin − actual spend</dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">An estimate from your numbers, not sales tracked by AdAura or Meta. Nothing here is saved.</p>
    </div>
  );
}

/** Decline evidence and the G4 replacement flow (FR-110–114). */
function Refresh({ canEdit }: { canEdit: boolean }) {
  const [stage, setStage] = useState<"evidence" | "generating" | "proposal" | "approved" | "dismissed">("evidence");
  return (
    <SectionCard
      icon={WarningIcon}
      tone="approval"
      title="Creative refresh recommended"
      titleId="refresh-title"
      description="Studio front · Autumn edit · Emerald"
      action={<Badge variant="warning">CTR −40.9%</Badge>}
      className="ring-2 ring-stage-approval"
      contentClassName="grid gap-4"
    >
        <dl className="grid gap-3 text-sm [grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr))]">
          {[
            ["Previous 7 days CTR", "2.20%"],
            ["Last 7 days CTR", "1.30%"],
            ["Trigger", "−25% with 1,000+ impressions"],
          ].map(([k, v]) => (
            <div key={k} className="rounded-xl border border-border bg-muted/70 p-3">
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="font-bold">{v}</dd>
            </div>
          ))}
        </dl>
        <div aria-live="polite" className="empty:hidden">
          {stage === "generating" && <FormMessage tone="info">Making a replacement from the approved inputs… the live ad keeps running.</FormMessage>}
          {stage === "approved" && <FormMessage tone="success">Replacement approved (G4). AdAura swaps the image in Meta and keeps the old ad’s history.</FormMessage>}
          {stage === "dismissed" && <FormMessage tone="info">Dismissed. AdAura will flag this ad again only if it declines further.</FormMessage>}
        </div>
        {stage === "proposal" && (
          <div className="grid gap-4 rounded-2xl border border-border bg-muted/70 p-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,11rem),1fr))]">
            {[
              { label: "Live now", src: "/sample/studio.webp" },
              { label: "Proposed replacement", src: "/sample/editorial.webp" },
            ].map((c) => (
              <figure key={c.label} className="grid gap-2">
                <div className="relative aspect-[4/5] overflow-hidden rounded-xl">
                  <Image src={c.src} alt={c.label} fill sizes="240px" className="object-cover" />
                </div>
                <figcaption className="text-sm font-bold">{c.label}</figcaption>
              </figure>
            ))}
            <p className="col-span-full text-sm">Same text, same budget, same audience. Only the image changes. Approving replaces the live ad’s image in Meta.</p>
          </div>
        )}
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            {stage === "evidence" && (
              <>
                <Button
                  onClick={() => {
                    setStage("generating");
                    window.setTimeout(() => setStage("proposal"), 2000);
                  }}
                >
                  <SparkleIcon />
                  Generate replacement
                </Button>
                <CostTag credits={rates.replacement} />
                <Button variant="ghost" onClick={() => setStage("dismissed")}>
                  <X />
                  Dismiss
                </Button>
              </>
            )}
            {stage === "generating" && (
              <Button loading loadingText="Generating…">
                Generate replacement
              </Button>
            )}
            {stage === "proposal" && (
              <>
                <Button onClick={() => setStage("approved")}>
                  <CheckIcon strokeWidth={2.4} />
                  Approve replacement
                </Button>
                <Button variant="outline" onClick={() => setStage("dismissed")}>
                  <X />
                  Keep the live ad
                </Button>
              </>
            )}
          </div>
        )}
    </SectionCard>
  );
}

/** A G5 budget proposal comparing eligible campaigns in one ad account (FR-115–120). */
function BudgetProposal({ canEdit }: { canEdit: boolean }) {
  const [decision, setDecision] = useState<"open" | "approved" | "rejected">("open");
  const before = budgetProposal.rows.reduce((s, r) => s + r.current, 0);
  const after = budgetProposal.rows.reduce((s, r) => s + r.proposed, 0);
  return (
    <SectionCard
      icon={BudgetIcon}
      tone="sun"
      title="Budget proposal"
      titleId="budget-title"
      description={`Zariya Fashion · Main. Total daily budget stays ${pkr(before)}. Expires 13 Dec 2026.`}
      action={<Badge variant="info">Needs approval</Badge>}
      contentClassName="grid gap-4"
    >
        <div className="overflow-hidden rounded-2xl border border-border">
          <Table>
            <caption className="sr-only">Proposed daily budgets</caption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Campaign</TableHead>
                <TableHead className="text-right">CPC, 7 days</TableHead>
                <TableHead className="text-right">Daily now</TableHead>
                <TableHead className="text-right">Proposed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {budgetProposal.rows.map((r) => (
                <TableRow key={r.campaign}>
                  <TableCell className="font-bold">{r.campaign}</TableCell>
                  <TableCell className="text-right tabular-nums">{pkr(r.cpc)}</TableCell>
                  <TableCell className="text-right tabular-nums">{pkr(r.current)}</TableCell>
                  <TableCell className="text-right">
                    <span className="inline-grid justify-items-end gap-0.5">
                      <span className="font-bold tabular-nums">{pkr(r.proposed)}</span>
                      <DeltaPill
                        delta={{
                          label: `${r.proposed > r.current ? "+" : "−"}${Math.abs(r.proposed - r.current).toLocaleString("en")}`,
                          direction: r.proposed > r.current ? "up" : "down",
                        }}
                      />
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="text-xs text-muted-foreground">
          Why: Autumn edit gets clicks at 42% lower cost. Totals before and after are equal ({pkr(before)} → {pkr(after)}). Advice from reported metrics, not a promise of results.
        </p>
        <div aria-live="polite" className="empty:hidden">
          {decision === "approved" && <FormMessage tone="success">Approved (G5). AdAura applies both budgets in Meta and confirms each one.</FormMessage>}
          {decision === "rejected" && <FormMessage tone="info">Rejected. Budgets stay as they are.</FormMessage>}
        </div>
        {canEdit && decision === "open" && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setDecision("approved")}>
              <CheckIcon strokeWidth={2.4} />
              Approve budgets
            </Button>
            <Button variant="outline" onClick={() => setDecision("rejected")}>
              <X />
              Reject
            </Button>
          </div>
        )}
    </SectionCard>
  );
}

/** Performance and optimization (UI contract 12; FR-101–120). Preview only. */
export function PerformanceScreen({ state, canEdit }: { state: "data" | "empty" | "stale"; canEdit: boolean }) {
  const [preset, setPreset] = useState<string>("7");
  const [range, setRange] = useState({ from: shiftDay(LAST_DAY, -6), to: LAST_DAY });
  const [compare, setCompare] = useState(true);
  const [campaign, setCampaign] = useState("all");
  const [metric, setMetric] = useState<MetricKey>("clicks");
  const [adMeasure, setAdMeasure] = useState<"ctr" | "clicks" | "spend">("ctr");
  const [showTable, setShowTable] = useState(false);

  const length = daysBetween(range.from, range.to);
  const prevFrom = shiftDay(range.from, -length);
  const prevTo = shiftDay(range.from, -1);

  const view = useMemo(() => {
    const current = daily(range.from, range.to, campaign);
    const previous = daily(prevFrom, prevTo, campaign);
    const totals = sum(current);
    const prevTotals = sum(previous);
    const pick = (row: (typeof current)[number]) => (metric === "ctr" ? (row.impressions ? (row.clicks / row.impressions) * 100 : 0) : row[metric]);
    const points: TrendPoint[] = current.map((row, i) => ({
      date: row.date,
      current: pick(row),
      previous: previous[i] ? pick(previous[i]) : undefined,
      previousDate: previous[i]?.date,
    }));
    const perAd = ads
      .filter((ad) => campaign === "all" || ad.campaignId === campaign)
      .map((ad) => ({
        ad,
        totals: sum(daily(range.from, range.to, campaign, ad.id)),
        prev: sum(daily(prevFrom, prevTo, campaign, ad.id)),
        days: daily(range.from, range.to, campaign, ad.id),
      }));
    const recent = daily(shiftDay(LAST_DAY, -55), LAST_DAY, campaign);
    const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, wd) => ({
      day,
      ctr: rateOf(sum(recent.filter((r) => new Date(`${r.date}T00:00:00Z`).getUTCDay() === wd))).ctr,
      best: false,
    }));
    const top = Math.max(...weekdays.map((w) => w.ctr));
    weekdays.forEach((w) => (w.best = w.ctr === top));
    return { current, totals, prevTotals, points, perAd, weekdays };
  }, [range.from, range.to, prevFrom, prevTo, campaign, metric]);

  if (state === "empty") {
    return (
      <section className="grid place-items-center gap-4 rounded-[1.75rem] border border-border bg-card px-6 py-16 text-center shadow-card">
        <IconTile icon={ChartIcon} tone="live" className="size-14 rounded-2xl" />
        <h2 className="text-xl font-extrabold">No results yet</h2>
        <p className="max-w-md text-sm text-muted-foreground">Results appear here after a campaign is live on Facebook Feed and Meta reports its first day.</p>
        <Button asChild>
          <Link href="/desk">Go to the Campaign desk</Link>
        </Button>
      </section>
    );
  }

  const meta = metricMeta[metric];
  const periodLabel = `${fmtDay(range.from)} – ${fmtDay(range.to)}`;
  const spendPace = view.totals.spend / (plannedDailySpend * length);
  const funnel = [
    { label: "Impressions", value: view.totals.impressions, note: "Times your ads were shown" },
    { label: "Reach", value: view.totals.reach, note: `${view.totals.impressions ? ((view.totals.reach / view.totals.impressions) * 100).toFixed(0) : 0}% of impressions` },
    { label: "Link clicks", value: view.totals.clicks, note: `${rateOf(view.totals).ctr.toFixed(2)}% click-through` },
  ];
  const adMeasureFormat =
    adMeasure === "ctr" ? (n: number) => `${n.toFixed(2)}%` : adMeasure === "spend" ? (n: number) => `PKR ${compactNumber(n)}` : (n: number) => n.toLocaleString("en");

  return (
    <div className="@container grid gap-6 [&>*]:min-w-0">
      {state === "stale" && (
        <FormMessage tone="error">
          Meta has not answered since 9 Dec 2026, 22:10. These numbers may be out of date. AdAura retries automatically; reconnecting the account can help.
        </FormMessage>
      )}

      <Filters
        preset={preset}
        range={range}
        compare={compare}
        campaign={campaign}
        stale={state === "stale"}
        onPreset={(id) => {
          const days = presets.find((p) => p.id === id)?.days ?? 7;
          setPreset(id);
          setRange({ from: shiftDay(LAST_DAY, -(days - 1)), to: LAST_DAY });
        }}
        onRange={(r) => {
          setPreset("custom");
          setRange(r.from <= r.to ? r : { from: r.to, to: r.from });
        }}
        onCompare={setCompare}
        onCampaign={setCampaign}
      />

      <ul className="grid grid-cols-1 gap-4 @md:grid-cols-2 @3xl:grid-cols-3 @7xl:grid-cols-6" aria-label={`Key results, ${periodLabel}`}>
        {kpiDefs.map((k, i) => {
          const now = value(view.totals, k.key);
          const before = value(view.prevTotals, k.key);
          return (
            <li key={k.key}>
              <StatCard
                icon={k.icon}
                label={k.label}
                value={k.format(now)}
                delta={compare ? change(now, before, k.good) : undefined}
                hint={compare ? `vs ${k.format(before)} the ${length} days before` : periodLabel}
                className="h-full"
              >
                <Sparkline
                  id={`kpi-${i}`}
                  values={view.current.map((row) =>
                    k.key === "ctr" ? (row.impressions ? row.clicks / row.impressions : 0) : k.key === "cpc" ? (row.clicks ? row.spend / row.clicks : 0) : row[k.key],
                  )}
                />
              </StatCard>
            </li>
          );
        })}
      </ul>

      <div className="grid items-start gap-6 @5xl:grid-cols-[minmax(0,1fr)_22rem]">
        <SectionCard
          icon={ChartIcon}
          tone="brief"
          title={`${meta.label} over time`}
          titleId="trend-title"
          description={compare ? `${periodLabel}, against the ${length} days before` : periodLabel}
          action={
            <Tabs value={metric} onValueChange={(v) => setMetric(v as MetricKey)}>
              <TabsList aria-label="Measure">
                {(Object.keys(metricMeta) as MetricKey[]).map((key) => (
                  <TabsTrigger key={key} value={key} className="px-3 text-xs">
                    {metricMeta[key].label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          }
          footer={
            <>
              <Button variant="ghost" size="sm" onClick={() => setShowTable((v) => !v)} aria-expanded={showTable} aria-controls="trend-table">
                <Table2 />
                {showTable ? "Hide the numbers" : "Show as a table"}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => downloadCsv(view.current)}>
                <Download />
                Download CSV
              </Button>
              <span className="ml-auto text-xs text-muted-foreground">Facebook Feed only · reported by Meta</span>
            </>
          }
        >
          <TrendChart points={view.points} metric={metric} compare={compare} />
          {showTable && (
            <div id="trend-table" className="mt-4 max-h-72 overflow-auto rounded-2xl border border-border">
              <Table>
                <caption className="sr-only">{meta.label} by day</caption>
                <TableHeader className="sticky top-0">
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Day</TableHead>
                    <TableHead className="text-right">This period</TableHead>
                    {compare && <TableHead className="text-right">Previous period</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {view.points.map((p) => (
                    <TableRow key={p.date}>
                      <TableCell>{fmtDay(p.date)}</TableCell>
                      <TableCell className="text-right font-bold tabular-nums">{meta.format(p.current)}</TableCell>
                      {compare && <TableCell className="text-right tabular-nums">{p.previous === undefined ? "—" : meta.format(p.previous)}</TableCell>}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </SectionCard>
        <SectionCard icon={SparkleIcon} tone="sun" title="How the rates are worked out" titleId="derived-title" description={periodLabel}>
          <Derived totals={view.totals} />
        </SectionCard>
      </div>

      <AutoGrid min="20rem" className="items-start gap-6">
        <SectionCard
          icon={VisualsIcon}
          tone="creative"
          title="Ads compared"
          titleId="ads-compare-title"
          description="Which image is doing the work"
          action={
            <ToggleGroup
              type="single"
              value={adMeasure}
              onValueChange={(v) => v && setAdMeasure(v as typeof adMeasure)}
              aria-label="Compare ads by"
              className="rounded-xl border border-border bg-muted p-1"
            >
              {(["ctr", "clicks", "spend"] as const).map((m) => (
                <ToggleGroupItem key={m} value={m} className="h-8 rounded-lg px-2.5 text-xs font-bold data-[state=on]:bg-card data-[state=on]:shadow-xs">
                  {m === "ctr" ? "CTR" : m === "clicks" ? "Clicks" : "Spend"}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          }
        >
          <AdBars
            format={adMeasureFormat}
            items={view.perAd.map(({ ad, totals }) => ({ name: ad.name, value: adMeasure === "ctr" ? rateOf(totals).ctr : totals[adMeasure] }))}
          />
        </SectionCard>
        <SectionCard icon={TimingIcon} tone="brief" title="Best days to advertise" titleId="weekday-title" description="Average CTR by weekday, last 8 weeks">
          <WeekdayChart items={view.weekdays} />
          <p className="mt-2 text-xs text-muted-foreground">{view.weekdays.find((w) => w.best)?.day} gets the most clicks per view (solid bar).</p>
        </SectionCard>
        <SectionCard icon={ObjectiveIcon} tone="live" title="From view to click" titleId="funnel-title" description={periodLabel}>
          <ol className="grid gap-2.5">
            {funnel.map((step, i) => (
              <li key={step.label} className="grid gap-1.5">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="font-bold">{step.label}</span>
                  <span className="font-extrabold tabular-nums">{step.value.toLocaleString("en")}</span>
                </div>
                <div className="h-3 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${funnel[0].value ? Math.max(4, (step.value / funnel[0].value) * 100) : 0}%`,
                      background: ["var(--chart-1)", "var(--chart-3)", "var(--chart-4)"][i],
                    }}
                  />
                </div>
                <span className="text-xs text-muted-foreground">{step.note}</span>
              </li>
            ))}
          </ol>
          <div className="mt-4 grid gap-2 rounded-2xl border border-border bg-muted/70 p-3.5">
            <div className="flex items-baseline justify-between text-sm">
              <span className="font-bold">Spend pacing</span>
              <span className="font-extrabold tabular-nums">{Math.round(spendPace * 100)}% of plan</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-card" aria-hidden="true">
              <div className={cn("h-full rounded-full", spendPace > 1.05 ? "bg-danger" : "bg-foreground")} style={{ width: `${Math.min(100, spendPace * 100)}%` }} />
            </div>
            <span className="text-xs text-muted-foreground">
              {pkr(view.totals.spend)} of {pkr(plannedDailySpend * length)} planned for these {length} days
            </span>
          </div>
        </SectionCard>
      </AutoGrid>

      <SectionCard icon={VisualsIcon} title="Ads" titleId="creatives-title" description={`Results by ad, ${periodLabel}`} flush>
        <Table className="min-w-[44rem]">
          <caption className="sr-only">Results by ad</caption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Ad</TableHead>
              <TableHead>Daily CTR</TableHead>
              <TableHead className="text-right">Impressions</TableHead>
              <TableHead className="text-right">CTR</TableHead>
              <TableHead className="text-right">CPC</TableHead>
              <TableHead className="text-right">Signal</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.perAd.map(({ ad, totals, prev, days }) => {
              const r = rateOf(totals);
              const tooNew = totals.impressions < 1000;
              const ctrChange = change(r.ctr, rateOf(prev).ctr, true);
              const declining = !tooNew && ctrChange !== undefined && ctrChange.direction === "down" && Number.parseFloat(ctrChange.label) <= -25;
              return (
                <TableRow key={ad.id}>
                  <TableCell>
                    <span className="flex items-center gap-3">
                      <span className="relative size-12 shrink-0 overflow-hidden rounded-xl border border-border">
                        <Image src={ad.src} alt="" fill sizes="48px" className="object-cover" />
                      </span>
                      <span className="grid">
                        <span className="font-bold">{ad.name}</span>
                        <span className="text-xs text-muted-foreground">{ad.campaign}</span>
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="w-36">
                    <Sparkline id={`ad-${ad.id}`} values={days.map((d) => (d.impressions ? d.clicks / d.impressions : 0))} color={declining ? "var(--danger)" : "var(--chart-1)"} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{totals.impressions.toLocaleString("en")}</TableCell>
                  <TableCell className="text-right">
                    <span className="inline-grid justify-items-end gap-0.5">
                      <span className="font-bold tabular-nums">{tooNew ? "No data yet" : `${r.ctr.toFixed(2)}%`}</span>
                      {!tooNew && compare && ctrChange && <DeltaPill delta={ctrChange} />}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{tooNew ? "—" : pkr(+r.cpc.toFixed(1))}</TableCell>
                  <TableCell className="text-right">
                    <Badge variant={tooNew ? "muted" : declining ? "warning" : "success"}>{tooNew ? "Too new" : declining ? "Declining" : "Strong"}</Badge>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </SectionCard>

      <AutoGrid min="24rem" fit className="items-start gap-6">
        <Refresh canEdit={canEdit} />
        <BudgetProposal canEdit={canEdit} />
      </AutoGrid>

      <AutoGrid min="24rem" fit className="items-start gap-6">
        <SectionCard
          icon={BudgetIcon}
          tone="sun"
          title="What did it earn? A scenario estimate"
          titleId="estimate-title"
          description="AdAura doesn’t see your sales. Enter your own numbers to compare with actual spend."
        >
          <Estimator actualSpend={view.totals.spend} />
        </SectionCard>
        <SectionCard icon={SparkleIcon} variant="panel" title="Weekly digest · 4–10 Dec" titleId="digest-title" description="What changed, in plain words">
          <ul className="grid gap-2.5 text-sm">
            {[
              "Reach grew while spend stayed on plan.",
              "Lifestyle courtyard is your strongest ad by click-through rate.",
              "Studio front lost about 40% of its CTR. A refresh is suggested above.",
              "One budget proposal is waiting for approval.",
            ].map((line) => (
              <li key={line} className="flex gap-2.5 rounded-xl bg-white/[0.06] px-3.5 py-2.5">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-sun" aria-hidden="true" />
                {line}
              </li>
            ))}
          </ul>
        </SectionCard>
      </AutoGrid>
    </div>
  );
}

function compactNumber(n: number) {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

function downloadCsv(rows: { date: string; impressions: number; reach: number; clicks: number; spend: number }[]) {
  const csv = ["date,impressions,reach,clicks,spend", ...rows.map((r) => [r.date, r.impressions, r.reach, r.clicks, r.spend].join(","))].join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "adaura-performance.csv";
  link.click();
  URL.revokeObjectURL(url);
}
