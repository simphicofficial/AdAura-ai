import "./calendar.css";
import { HybridCalendar } from "@/features/occasions/hybrid-calendar";
import type { Metadata } from "next";
import Link from "next/link";
import { PageTitle } from "@/components/app/page";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { OccasionList, refOf } from "@/features/occasions/calendar-parts";
import { SettingsForm } from "@/features/occasions/forms";
import { monthCells, regionNames } from "@/features/occasions/month";
import { TimingPanel } from "@/features/occasions/timing-panel";
import { newIdempotencyKey } from "@/server/actions";
import { getAuthorizedApiClient, getMe, toFailure } from "@/server/api";
import { BellIcon } from "@/components/icons";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campaign calendar" };

// `occasion` and `occurrence` come from links in notices and emails.
type SearchParams = Promise<{
  day?: string;
  range?: string;
  demo?: string;
  month?: string;
  region?: string;
  selected?: string;
  occasion?: string;
  occurrence?: string;
}>;
type Region = "PK" | "IN" | "BD";

export default async function OccasionsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const region = params.region && Object.hasOwn(regionNames, params.region) ? (params.region as Region) : undefined;
  const wanted = params.selected ?? (params.occasion ? `${params.occasion}|${params.occurrence}` : undefined);
  const askedMonth = params.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : undefined;

  const demo = params.demo !== undefined;
  if (demo) {
    const me = await getMe();
    if (!me.data) return routeFailure(toFailure(me.response.status, me.error));
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return <HybridCalendar key="demo" demo today={today} month={today.slice(0, 7)} region={region ?? "PK"}
      timezone="Asia/Karachi" events={[]} canEdit={me.data.capabilities.includes("edit_brand_and_drafts")} />;
  }

  let loaded;
  try {
    const client = await getAuthorizedApiClient();
    const monthOf = (m: string) => {
      const cells = monthCells(m);
      return client.GET("/v1/occasions", { params: { query: { region, from: cells[0].date, to: cells[cells.length - 1].date } } });
    };
    // The month shown defaults to the business's "today", which the API returns. Fetch the most
    // likely month alongside everything else; only a month boundary in another time zone refetches.
    const guess = askedMonth ?? new Date().toISOString().slice(0, 7);
    const [me, settings, ahead, guessed] = await Promise.all([
      getMe(),
      client.GET("/v1/business"),
      client.GET("/v1/occasions", { params: { query: { region } } }),
      monthOf(guess),
    ]);
    const month = askedMonth ?? ahead.data?.today.slice(0, 7) ?? guess;
    const inMonth = month === guess ? guessed : await monthOf(month);
    loaded = { me, settings, ahead, inMonth, month };
  } catch {
    return (
      <>
        <PageTitle className="mb-6">Occasion calendar</PageTitle>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }

  const { me, settings, ahead, inMonth, month } = loaded;
  if (!me.data || !ahead.data) {
    return (
      <>
        <PageTitle className="mb-6">Occasion calendar</PageTitle>
        {routeFailure(me.data ? toFailure(ahead.response.status, ahead.error) : toFailure(me.response.status, me.error))}
      </>
    );
  }

  if (!inMonth.data) return routeFailure(toFailure(inMonth.response.status, inMonth.error));
  const requestedDay = monthCells(month).find(cell => cell.inMonth && cell.date === params.day)?.date;
  const range = params.range === "Week" || params.range === "Agenda" ? params.range : "Month";
  const canEdit = me.data.capabilities.includes("edit_brand_and_drafts");
  const isOwner = me.data.role === "owner";
  const page = ahead.data;
  const shownRegion = page.region;
  const occasions = page.occasions;
  const selected =
    occasions.find((o) => refOf(o) === wanted) ??
    inMonth.data?.occasions.find((o) => refOf(o) === wanted) ??
    occasions.find((o) => o.status === "upcoming" || o.status === "today");

  const hrefFor = (next: { month?: string; selected?: string }) => {
    const search = new URLSearchParams();
    const m = next.month ?? month;
    if (m) search.set("month", m);
    if (region) search.set("region", region);
    const sel = next.selected ?? (selected ? refOf(selected) : undefined);
    if (sel) search.set("selected", sel);
    return `/occasions?${search.toString()}`;
  };

  return (
    <>
      <HybridCalendar
        key={[month, shownRegion, wanted, requestedDay, range].join(":")}
        initialRange={range}
        today={page.today}
        month={month}
        region={shownRegion}
        timezone={settings.data?.timezone ?? ""}
        events={inMonth.data.occasions.map(o => ({ id: refOf(o), name: o.name, date: o.date }))}
        selectedDate={requestedDay ?? selected?.date}
        canEdit={canEdit}
        idempotencyKey={newIdempotencyKey()}
      />
      <div className="occasion-extra mt-5 grid items-start gap-5 xl:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
        <div className="grid min-w-0 gap-6">
          <OccasionList occasions={occasions} hrefFor={hrefFor} selected={selected ? refOf(selected) : undefined} />
        </div>
        <div id="timing" className="grid min-w-0 scroll-mt-20 gap-6 xl:sticky xl:top-5">
          <TimingPanel occasion={selected} region={shownRegion} canEdit={canEdit} />
          <section aria-label="Occasion reminders" className="flex gap-3 rounded-xl border border-info/15 bg-info-soft px-4 py-3.5 text-sm text-muted-foreground">
            <BellIcon className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />
            <p>
              <strong className="font-semibold text-foreground">Occasion reminders.</strong> Relevant occasions appear in your
              notifications within 14 days. You can also get an email when it is time to start:{" "}
              <Link href="/notifications" className="font-semibold text-foreground underline underline-offset-2">
                choose your emails
              </Link>
              . Lunar dates remain estimates and can be adjusted.
            </p>
          </section>
          {isOwner && settings.data && <SettingsForm settings={settings.data} />}
        </div>
      </div>
    </>
  );
}
