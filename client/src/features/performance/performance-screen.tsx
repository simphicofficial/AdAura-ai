"use client";

import { format as formatDate } from "date-fns";
import { CalendarRange, ChartLine, Download, Table2, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useMemo, useState } from "react";
import type { DateRange } from "react-day-picker";
import { FormMessage } from "@/components/app/page";
import { DeltaPill, type Delta } from "@/components/app/surface";
import { IconTile } from "@/components/app/sunny";
import { DsCard, DsCardBody, DsCardFoot, DsCardHead, KvRow, ListRow } from "@/components/ds/card";
import { Legend, LegendItem, Meter, RankedBars, Segmented, Sparkline, toolButtonClass } from "@/components/ds/chart";
import { StatTile } from "@/components/ds/stat";
import { TableCard, TableTitleBar, tableClass, tdClass, thClass, trClass } from "@/components/ds/table";
import { BudgetIcon, ChartIcon, CheckIcon, ObjectiveIcon, SparkleIcon, TimingIcon, VisualsIcon, WarningIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { CostTag } from "@/features/preview/preview-notice";
import { budgetProposal, rates } from "@/features/preview/sample";
import { cn } from "@/lib/utils";
import { compact, metricMeta, TrendChart, WeekdayChart, type MetricKey, type TrendPoint } from "./charts";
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

/** A sparkline is mint when the change is good news, rose when it is bad, violet when it is neither. */
const trendColor = (delta: Delta | undefined) => (delta?.good === true ? "var(--mint)" : delta?.good === false ? "var(--rose)" : "var(--chart-1)");

/** The filter bar (ao-filterbar): one date range for every card, a previous-period comparison and a campaign filter. */
function Filters({
  preset,
  range,
  compare,
  campaign,
  onPreset,
  onRange,
  onCompare,
  onCampaign,
}: {
  preset: string;
  range: { from: string; to: string };
  compare: boolean;
  campaign: string;
  onPreset: (id: string) => void;
  onRange: (r: { from: string; to: string }) => void;
  onCompare: (on: boolean) => void;
  onCampaign: (id: string) => void;
}) {
  const [draft, setDraft] = useState<DateRange | undefined>();
  const [open, setOpen] = useState(false);
  const first = allDates[0];
  return (
    <section
      aria-label="Filters"
      className="ds-surface sticky top-[calc(var(--header-height)+0.5rem)] z-10 flex flex-wrap items-center gap-2 rounded-2xl px-4 py-3 backdrop-blur"
    >
      <Segmented
        label="Date range"
        value={preset === "custom" ? "" : preset}
        onChange={onPreset}
        items={presets.map((p) => ({ value: p.id, label: p.label, ariaLabel: `Last ${p.days} days` }))}
      />
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setDraft({ from: new Date(`${range.from}T00:00:00`), to: new Date(`${range.to}T00:00:00`) });
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(toolButtonClass, preset === "custom" && "bg-violet-soft text-violet-ink shadow-none [&_svg]:text-violet-ink")}
          >
            <CalendarRange />
            <span className="tabular-nums">
              {fmtDay(range.from)} – {fmtDay(range.to)}
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto p-3">
          <Calendar
            mode="range"
            numberOfMonths={2}
            defaultMonth={new Date(`${shiftDay(range.to, -30)}T00:00:00`)}
            selected={draft}
            onSelect={setDraft}
            disabled={{ before: new Date(`${first}T00:00:00`), after: new Date(`${LAST_DAY}T00:00:00`) }}
          />
          <div className="flex items-center justify-between gap-3 border-t border-line-soft pt-3">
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
      <div className="flex h-8 items-center gap-2 px-1.5">
        <Switch id="compare" checked={compare} onCheckedChange={onCompare} />
        <Label htmlFor="compare" className="text-[12.5px] font-bold whitespace-nowrap text-ink-2">
          Compare to previous
        </Label>
      </div>
      <div className="ml-auto w-52 max-w-full">
        <label htmlFor="campaign-filter" className="sr-only">
          Campaign
        </label>
        <NativeSelect id="campaign-filter" size="sm" value={campaign} onChange={(e) => onCampaign(e.target.value)}>
          {campaigns.map((c) => (
            <NativeSelectOption key={c.id} value={c.id}>
              {c.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
    </section>
  );
}

const kpiDefs: { key: keyof Totals | "ctr" | "cpc"; label: string; icon: typeof ChartIcon; good?: boolean; format: (n: number) => string }[] = [
  { key: "impressions", label: "Impressions", icon: VisualsIcon, good: true, format: (n) => Math.round(n).toLocaleString("en") },
  { key: "reach", label: "Reach", icon: ObjectiveIcon, good: true, format: (n) => Math.round(n).toLocaleString("en") },
  { key: "clicks", label: "Link clicks", icon: ChartIcon, good: true, format: (n) => Math.round(n).toLocaleString("en") },
  { key: "ctr", label: "Click-through rate", icon: SparkleIcon, good: true, format: (n) => `${n.toFixed(2)}%` },
  { key: "cpc", label: "Cost per link click", icon: BudgetIcon, good: false, format: (n) => `PKR ${n.toFixed(2)}` },
  { key: "spend", label: "Ad spend", icon: TimingIcon, format: (n) => `PKR ${n >= 100_000 ? compact(n) : Math.round(n).toLocaleString("en")}` },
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
    <div>
      {rows.map((row) => (
        <ListRow key={row.label} title={row.label} meta={<span title={row.formula}>{row.formula}</span>} end={<span className="text-[15px] font-extrabold tabular-nums">{row.value}</span>} />
      ))}
    </div>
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
      <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr))]">
        {[
          { id: "units", label: "Orders from ads", value: units, set: setUnits },
          { id: "price", label: "Average price (PKR)", value: price, set: setPrice },
          { id: "margin", label: "Margin (%)", value: margin, set: setMargin },
        ].map((f) => (
          <label key={f.id} className="grid min-w-0 gap-1.5 text-[13px] font-bold">
            <span className="truncate">{f.label}</span>
            <Input type="number" min={0} value={f.value} onChange={(e) => f.set(Number(e.target.value) || 0)} />
          </label>
        ))}
      </div>
      <dl className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr))]" aria-live="polite">
        <div className="min-w-0 rounded-xl bg-surface-sunken px-4 py-3.5 shadow-[inset_0_0_0_1px_var(--line-soft)]">
          <dt className="text-[12.5px] font-bold text-muted-foreground">Estimated ROAS</dt>
          <dd className="mt-1 text-[22px] leading-7 font-extrabold tabular-nums">{roas.toFixed(2)}×</dd>
          <dd className="truncate text-xs text-muted-foreground" title={`orders × price ÷ actual spend = ${revenue.toLocaleString()} ÷ ${spend.toLocaleString()}`}>
            orders × price ÷ actual spend
          </dd>
        </div>
        <div className="min-w-0 rounded-xl bg-surface-sunken px-4 py-3.5 shadow-[inset_0_0_0_1px_var(--line-soft)]">
          <dt className="text-[12.5px] font-bold text-muted-foreground">Estimated contribution</dt>
          <dd className={cn("mt-1 text-[22px] leading-7 font-extrabold whitespace-nowrap tabular-nums", contribution < 0 && "text-danger")}>{pkr(Math.round(contribution))}</dd>
          <dd className="truncate text-xs text-muted-foreground">orders × price × margin − spend</dd>
        </div>
      </dl>
    </div>
  );
}

/** Decline evidence and the G4 replacement flow (FR-110–114). */
function Refresh({ canEdit }: { canEdit: boolean }) {
  const [stage, setStage] = useState<"evidence" | "generating" | "proposal" | "approved" | "dismissed">("evidence");
  return (
    <DsCard aria-labelledby="refresh-title">
      <DsCardHead
        icon={WarningIcon}
        tone="approval"
        title="Creative refresh recommended"
        titleId="refresh-title"
        sub="Studio front · Autumn edit · Emerald"
        actions={<Badge variant="warning">CTR −40.9%</Badge>}
      />
      <DsCardBody className="flex flex-col gap-4">
        <div>
          <KvRow label="Previous 7 days CTR" value="2.20%" />
          <KvRow label="Last 7 days CTR" value="1.30%" />
          <KvRow label="Trigger" value="−25% with 1,000+ impressions" />
        </div>
        <div aria-live="polite" className="empty:hidden">
          {stage === "generating" && <FormMessage tone="info">Making a replacement from the approved inputs… the live ad keeps running.</FormMessage>}
          {stage === "approved" && <FormMessage tone="success">Replacement approved (G4). AdAura swaps the image in Meta and keeps the old ad’s history.</FormMessage>}
          {stage === "dismissed" && <FormMessage tone="info">Dismissed. AdAura will flag this ad again only if it declines further.</FormMessage>}
        </div>
        {stage === "proposal" && (
          <div className="grid gap-4 rounded-xl bg-surface-sunken p-4 shadow-[inset_0_0_0_1px_var(--line-soft)] [grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr))]">
            {[
              { label: "Live now", src: "/sample/studio.webp" },
              { label: "Proposed replacement", src: "/sample/editorial.webp" },
            ].map((c) => (
              <figure key={c.label} className="grid min-w-0 gap-2">
                <div className="relative aspect-[4/5] overflow-hidden rounded-xl">
                  <Image src={c.src} alt={c.label} fill sizes="240px" className="object-cover" />
                </div>
                <figcaption className="truncate text-[13px] font-bold">{c.label}</figcaption>
              </figure>
            ))}
            <p className="col-span-full text-[13px] text-ink-2">Only the image changes. Approving replaces the live ad’s image in Meta.</p>
          </div>
        )}
        {canEdit && (
          <div className="mt-auto flex flex-wrap items-center gap-2">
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
      </DsCardBody>
    </DsCard>
  );
}

/** A G5 budget proposal comparing eligible campaigns in one ad account (FR-115–120). */
function BudgetProposal({ canEdit }: { canEdit: boolean }) {
  const [decision, setDecision] = useState<"open" | "approved" | "rejected">("open");
  const before = budgetProposal.rows.reduce((s, r) => s + r.current, 0);
  const after = budgetProposal.rows.reduce((s, r) => s + r.proposed, 0);
  return (
    <DsCard aria-labelledby="budget-title">
      <DsCardHead
        icon={BudgetIcon}
        tone="sun"
        title="Budget proposal"
        titleId="budget-title"
        sub={`Zariya Fashion · Main · total stays ${pkr(before)} a day · expires 13 Dec`}
        actions={<Badge variant="info">Needs approval</Badge>}
      />
      <DsCardBody className="flex flex-col gap-4">
        <div className="relative min-w-0 overflow-x-auto rounded-xl shadow-[inset_0_0_0_1px_var(--line-soft)]">
          <table className={cn(tableClass, "min-w-[34rem]")}>
            <caption className="sr-only">Proposed daily budgets</caption>
            <thead>
              <tr>
                <th scope="col" className={cn(thClass, "rounded-tl-xl border-t-0")}>
                  Campaign
                </th>
                <th scope="col" className={cn(thClass, "w-28 border-t-0 text-right")}>
                  CPC, 7 days
                </th>
                <th scope="col" className={cn(thClass, "w-28 border-t-0 text-right")}>
                  Daily now
                </th>
                <th scope="col" className={cn(thClass, "w-48 rounded-tr-xl border-t-0 text-right")}>
                  Proposed
                </th>
              </tr>
            </thead>
            <tbody>
              {budgetProposal.rows.map((r) => (
                <tr key={r.campaign} className={trClass}>
                  <td className={cn(tdClass, "font-bold")} title={r.campaign}>
                    {r.campaign}
                  </td>
                  <td className={cn(tdClass, "text-right tabular-nums")}>{pkr(r.cpc)}</td>
                  <td className={cn(tdClass, "text-right tabular-nums")}>{pkr(r.current)}</td>
                  <td className={cn(tdClass, "text-right")}>
                    <span className="inline-flex items-center justify-end gap-2">
                      <span className="font-extrabold tabular-nums">{pkr(r.proposed)}</span>
                      <DeltaPill
                        delta={{
                          label: `${r.proposed > r.current ? "+" : "−"}${Math.abs(r.proposed - r.current).toLocaleString("en")}`,
                          direction: r.proposed > r.current ? "up" : "down",
                        }}
                      />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs leading-[18px] text-muted-foreground">
          Autumn edit gets clicks at 42% lower cost. Totals before and after are equal ({pkr(before)} → {pkr(after)}). Advice from reported metrics, not a promise of results.
        </p>
        <div aria-live="polite" className="empty:hidden">
          {decision === "approved" && <FormMessage tone="success">Approved (G5). AdAura applies both budgets in Meta and confirms each one.</FormMessage>}
          {decision === "rejected" && <FormMessage tone="info">Rejected. Budgets stay as they are.</FormMessage>}
        </div>
        {canEdit && decision === "open" && (
          <div className="mt-auto flex flex-wrap gap-2">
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
      </DsCardBody>
    </DsCard>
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
      <DsCard className="items-center gap-2.5 px-6 py-16 text-center">
        <IconTile icon={ChartIcon} tone="brief" className="size-14 rounded-2xl [&_svg]:size-6" />
        <h2 className="mt-1 text-[15px] font-extrabold">No results yet</h2>
        <p className="max-w-[300px] text-[13px] text-muted-foreground">Results appear after a campaign is live on Facebook Feed and Meta reports its first day.</p>
        <Button asChild className="mt-2">
          <Link href="/desk">Go to the Campaign desk</Link>
        </Button>
      </DsCard>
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
    adMeasure === "ctr" ? (n: number) => `${n.toFixed(2)}%` : adMeasure === "spend" ? (n: number) => `PKR ${compact(n)}` : (n: number) => n.toLocaleString("en");
  const metricTotal = metric === "ctr" ? rateOf(view.totals).ctr : view.totals[metric];
  const metricPrev = metric === "ctr" ? rateOf(view.prevTotals).ctr : view.prevTotals[metric];
  const metricDelta = change(metricTotal, metricPrev, metric === "spend" ? undefined : true);

  return (
    <div className="@container grid gap-5 [&>*]:min-w-0">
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

      <ul className="grid grid-cols-1 gap-5 @md:grid-cols-2 @3xl:grid-cols-3" aria-label={`Key results, ${periodLabel}`}>
        {kpiDefs.map((k) => {
          const now = value(view.totals, k.key);
          const before = value(view.prevTotals, k.key);
          const delta = change(now, before, k.good);
          return (
            <li key={k.key}>
              <StatTile
                icon={k.icon}
                label={k.label}
                value={k.format(now)}
                delta={compare && delta ? <DeltaPill delta={delta} /> : undefined}
                foot={compare ? `vs ${k.format(before)} the ${length} days before${k.good === false ? ", lower is better" : ""}` : periodLabel}
              >
                <Sparkline
                  color={compare ? trendColor(delta) : "var(--chart-1)"}
                  values={view.current.map((row) =>
                    k.key === "ctr" ? (row.impressions ? row.clicks / row.impressions : 0) : k.key === "cpc" ? (row.clicks ? row.spend / row.clicks : 0) : row[k.key],
                  )}
                />
              </StatTile>
            </li>
          );
        })}
      </ul>

      <div className="grid gap-5 @5xl:grid-cols-[minmax(0,1fr)_22rem]">
        <DsCard aria-labelledby="trend-title">
          <DsCardHead
            title={`${meta.label} over time`}
            titleId="trend-title"
            sub={`Daily · ${periodLabel} · Facebook Feed`}
            actions={
              <Segmented
                label="Measure"
                value={metric}
                onChange={setMetric}
                items={(Object.keys(metricMeta) as MetricKey[]).map((key) => ({ value: key, label: metricMeta[key].label }))}
              />
            }
          />
          <DsCardBody className="pt-3.5">
            <div className="mb-3.5 flex min-w-0 items-center justify-between gap-3">
              <Legend>
                <LegendItem color="var(--chart-1)" label="This period" value={meta.format(metricTotal)} />
                {compare && <LegendItem color="var(--chart-2)" mark="dash" label={`Previous ${length} days`} value={meta.format(metricPrev)} />}
              </Legend>
              {compare && metricDelta && <DeltaPill delta={metricDelta} />}
            </div>
            {showTable ? (
              <div id="trend-table" className="relative max-h-[250px] overflow-auto rounded-xl shadow-[inset_0_0_0_1px_var(--line-soft)]">
                <table className={tableClass}>
                  <caption className="sr-only">{meta.label} by day</caption>
                  <thead className="sticky top-0 z-[1]">
                    <tr>
                      <th scope="col" className={cn(thClass, "border-t-0")}>
                        Day
                      </th>
                      <th scope="col" className={cn(thClass, "border-t-0 text-right")}>
                        This period
                      </th>
                      {compare && (
                        <th scope="col" className={cn(thClass, "border-t-0 text-right")}>
                          Previous period
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {view.points.map((p) => (
                      <tr key={p.date} className={trClass}>
                        <td className={cn(tdClass, "h-11")}>{fmtDay(p.date)}</td>
                        <td className={cn(tdClass, "h-11 text-right font-extrabold tabular-nums")}>{meta.format(p.current)}</td>
                        {compare && <td className={cn(tdClass, "h-11 text-right tabular-nums")}>{p.previous === undefined ? "—" : meta.format(p.previous)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <TrendChart
                points={view.points}
                metric={metric}
                compare={compare}
                label={`${meta.label} per day, ${periodLabel}${compare ? `, against the ${length} days before` : ""}`}
              />
            )}
          </DsCardBody>
          <DsCardFoot>
            <button type="button" className={toolButtonClass} onClick={() => setShowTable((v) => !v)} aria-pressed={showTable}>
              {showTable ? <ChartLine /> : <Table2 />}
              {showTable ? "Show chart" : "Show as table"}
            </button>
            <button type="button" className={toolButtonClass} onClick={() => downloadCsv(view.current)}>
              <Download />
              Download CSV
            </button>
            <span className="ml-auto truncate">Reported by Meta</span>
          </DsCardFoot>
        </DsCard>
        <DsCard aria-labelledby="derived-title">
          <DsCardHead icon={SparkleIcon} title="How the rates are worked out" titleId="derived-title" sub={periodLabel} />
          <DsCardBody className="pt-2">
            <Derived totals={view.totals} />
          </DsCardBody>
        </DsCard>
      </div>

      <div className="grid gap-5 @3xl:grid-cols-2 @6xl:grid-cols-3">
        <DsCard aria-labelledby="ads-compare-title">
          <DsCardHead
            title="Ads compared"
            titleId="ads-compare-title"
            sub={periodLabel}
            actions={
              <Segmented
                label="Compare ads by"
                value={adMeasure}
                onChange={setAdMeasure}
                items={[
                  { value: "ctr", label: "CTR" },
                  { value: "clicks", label: "Clicks" },
                  { value: "spend", label: "Spend" },
                ]}
              />
            }
          />
          <DsCardBody className="flex flex-col justify-center">
            <RankedBars
              label={`Ads by ${adMeasure === "ctr" ? "click-through rate" : adMeasure}`}
              format={adMeasureFormat}
              items={view.perAd.map(({ ad, totals }) => ({ name: ad.name, meta: ad.campaign, value: adMeasure === "ctr" ? rateOf(totals).ctr : totals[adMeasure] }))}
            />
          </DsCardBody>
        </DsCard>
        <DsCard aria-labelledby="weekday-title">
          <DsCardHead title="Best days to advertise" titleId="weekday-title" sub="Average CTR · last 8 weeks" />
          <DsCardBody className="pt-2 pb-4">
            <WeekdayChart items={view.weekdays} />
          </DsCardBody>
          <DsCardFoot>
            <span className="truncate">Best: {view.weekdays.find((w) => w.best)?.day}, the solid bar</span>
          </DsCardFoot>
        </DsCard>
        <DsCard aria-labelledby="funnel-title" className="@3xl:@max-6xl:col-span-2">
          <DsCardHead title="From view to click" titleId="funnel-title" sub={periodLabel} />
          <DsCardBody className="flex flex-col justify-between gap-4">
            <ol className="grid gap-3">
              {funnel.map((step) => (
                <li key={step.label} className="grid gap-1.5">
                  <div className="flex min-w-0 items-baseline justify-between gap-3 text-[13px]">
                    <span className="truncate font-bold">{step.label}</span>
                    <span className="font-extrabold whitespace-nowrap tabular-nums">{step.value.toLocaleString("en")}</span>
                  </div>
                  <Meter value={funnel[0].value ? Math.max(0.03, step.value / funnel[0].value) : 0} />
                  <span className="truncate text-xs text-muted-foreground">{step.note}</span>
                </li>
              ))}
            </ol>
            <div className="grid gap-2 rounded-xl bg-surface-sunken px-4 py-3.5 shadow-[inset_0_0_0_1px_var(--line-soft)]">
              <div className="flex min-w-0 items-baseline justify-between gap-3 text-[13px]">
                <span className="truncate font-bold">Spend pacing</span>
                <span className="font-extrabold whitespace-nowrap tabular-nums">{Math.round(spendPace * 100)}% of plan</span>
              </div>
              <Meter value={spendPace} tone={spendPace > 1.05 ? "rose" : "mint"} />
              <span className="truncate text-xs text-muted-foreground">
                {pkr(view.totals.spend)} of {pkr(plannedDailySpend * length)} planned
              </span>
            </div>
          </DsCardBody>
        </DsCard>
      </div>

      <TableCard aria-labelledby="creatives-title">
        <TableTitleBar title="Ads" titleId="creatives-title" count={`${view.perAd.length} · ${periodLabel}`} />
        <div className="relative mt-3.5 min-w-0 overflow-x-auto">
          <table className={cn(tableClass, "min-w-[46rem]")}>
            <caption className="sr-only">Results by ad</caption>
            <thead>
              <tr>
                <th scope="col" className={thClass}>
                  Ad
                </th>
                <th scope="col" className={cn(thClass, "w-36")}>
                  Daily CTR
                </th>
                <th scope="col" className={cn(thClass, "w-32 text-right")}>
                  Impressions
                </th>
                <th scope="col" className={cn(thClass, "w-40 text-right")}>
                  CTR
                </th>
                <th scope="col" className={cn(thClass, "w-28 text-right")}>
                  CPC
                </th>
                <th scope="col" className={cn(thClass, "w-32 text-right")}>
                  Signal
                </th>
              </tr>
            </thead>
            <tbody>
              {view.perAd.map(({ ad, totals, prev, days }) => {
                const r = rateOf(totals);
                const tooNew = totals.impressions < 1000;
                const ctrChange = change(r.ctr, rateOf(prev).ctr, true);
                const declining = !tooNew && ctrChange !== undefined && ctrChange.direction === "down" && Number.parseFloat(ctrChange.label) <= -25;
                return (
                  <tr key={ad.id} className={trClass}>
                    <td className={tdClass}>
                      <span className="flex min-w-0 items-center gap-3">
                        <span className="relative size-10 shrink-0 overflow-hidden rounded-xl">
                          <Image src={ad.src} alt="" fill sizes="40px" className="object-cover" />
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate font-bold">{ad.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">{ad.campaign}</span>
                        </span>
                      </span>
                    </td>
                    <td className={tdClass}>
                      <Sparkline values={days.map((d) => (d.impressions ? d.clicks / d.impressions : 0))} color={declining ? "var(--rose)" : "var(--chart-1)"} />
                    </td>
                    <td className={cn(tdClass, "text-right tabular-nums")}>{totals.impressions.toLocaleString("en")}</td>
                    <td className={cn(tdClass, "text-right")}>
                      <span className="inline-flex items-center justify-end gap-2">
                        <span className="font-extrabold tabular-nums">{tooNew ? "No data yet" : `${r.ctr.toFixed(2)}%`}</span>
                        {!tooNew && compare && ctrChange && <DeltaPill delta={ctrChange} />}
                      </span>
                    </td>
                    <td className={cn(tdClass, "text-right tabular-nums")}>{tooNew ? "—" : pkr(+r.cpc.toFixed(1))}</td>
                    <td className={cn(tdClass, "text-right")}>
                      <Badge variant={tooNew ? "muted" : declining ? "warning" : "success"}>{tooNew ? "Too new" : declining ? "Declining" : "Strong"}</Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </TableCard>

      <div className="grid gap-5 @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <BudgetProposal canEdit={canEdit} />
        <Refresh canEdit={canEdit} />
        <DsCard aria-labelledby="estimate-title">
          <DsCardHead icon={BudgetIcon} tone="sun" title="What did it earn? A scenario estimate" titleId="estimate-title" sub="Your own sales numbers against actual spend" />
          <DsCardBody>
            <Estimator actualSpend={view.totals.spend} />
          </DsCardBody>
          <DsCardFoot>
            <span className="truncate">An estimate from your numbers, not sales tracked by AdAura or Meta. Nothing is saved.</span>
          </DsCardFoot>
        </DsCard>
        <section aria-labelledby="digest-title" className="aura-glow flex min-w-0 flex-col rounded-2xl bg-panel px-6 pt-5 pb-6 text-panel-foreground shadow-hero">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-white/10 text-sun" aria-hidden="true">
              <SparkleIcon className="size-[18px]" />
            </span>
            <h2 id="digest-title" className="truncate text-base leading-[22px] font-extrabold text-panel-foreground">
              Weekly digest · 4–10 Dec
            </h2>
          </div>
          <ul className="mt-4 grid flex-1 auto-rows-fr gap-2 text-[13.5px]">
            {[
              "Reach grew while spend stayed on plan.",
              "Lifestyle courtyard is your strongest ad by click-through rate.",
              "Studio front lost about 40% of its CTR. A refresh is suggested.",
              "One budget proposal is waiting for approval.",
            ].map((line) => (
              <li key={line} className="flex min-w-0 items-center gap-2.5 rounded-xl bg-white/[0.06] px-3.5 py-2.5 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]">
                <span className="size-1.5 shrink-0 rounded-full bg-sun" aria-hidden="true" />
                {line}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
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
