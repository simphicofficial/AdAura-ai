import "./calendar.css";
import { HybridCalendar } from "@/features/occasions/hybrid-calendar";
import type { Metadata } from "next";
import { PageTitle } from "@/components/app/page";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { type EventDay, refOf } from "@/features/occasions/calendar-model";
import { loadCampaignDays } from "@/features/occasions/load";
import { monthCells, regionNames } from "@/features/occasions/month";
import { newIdempotencyKey } from "@/server/actions";
import { getAuthorizedApiClient, getMe, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Campaign calendar" };

// `occasion` and `occurrence` come from links in notices and emails.
type SearchParams = Promise<{
  day?: string;
  range?: string;
  demo?: string;
  month?: string;
  region?: string;
  occasion?: string;
  occurrence?: string;
}>;
type Region = "PK" | "IN" | "BD";

export default async function OccasionsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const region = params.region && Object.hasOwn(regionNames, params.region) ? (params.region as Region) : undefined;
  const wanted = params.occasion ? `${params.occasion}|${params.occurrence}` : undefined;
  const askedMonth = params.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : undefined;

  const demo = params.demo !== undefined;
  if (demo) {
    const me = await getMe();
    if (!me.data) return routeFailure(toFailure(me.response.status, me.error));
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return <HybridCalendar key="demo" demo today={today} month={today.slice(0, 7)} region={region ?? "PK"}
      timezone="Asia/Karachi" events={[]} canEdit={me.data.capabilities.includes("edit_brand_and_drafts")} />;
  }

  const campaigns = loadCampaignDays();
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
    const [me, ahead, guessed] = await Promise.all([
      getMe(),
      client.GET("/v1/occasions", { params: { query: { region } } }),
      monthOf(guess),
    ]);
    // A notice can lead to an occasion in a later month.
    const opened = ahead.data?.occasions.find((o) => refOf(o) === wanted);
    const month = askedMonth ?? (opened?.date ?? ahead.data?.today)?.slice(0, 7) ?? guess;
    const inMonth = month === guess ? guessed : await monthOf(month);
    loaded = { me, ahead, inMonth, month };
  } catch {
    return (
      <>
        <PageTitle className="mb-6">Occasion calendar</PageTitle>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }

  const { me, ahead, inMonth, month } = loaded;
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
  const { today, timezone, region: shownRegion } = ahead.data;
  // The month on screen, then what is coming: the calendar's day details look past the month's end.
  const events = new Map<string, EventDay>();
  for (const o of [...inMonth.data.occasions, ...ahead.data.occasions]) {
    events.set(refOf(o), { id: refOf(o), name: o.name, date: o.date, occasion: o });
  }
  const opened = wanted ? events.get(wanted) : undefined;
  const nextUp = ahead.data.occasions.find((o) => o.status === "upcoming" || o.status === "today");

  return (
    <HybridCalendar
      key={[month, shownRegion, wanted, requestedDay, range].join(":")}
      initialRange={range}
      today={today}
      month={month}
      region={shownRegion}
      timezone={timezone}
      events={[...events.values()]}
      campaigns={campaigns}
      selectedDate={requestedDay ?? opened?.date ?? nextUp?.date}
      opened={opened?.id}
      canEdit={me.data.capabilities.includes("edit_brand_and_drafts")}
      idempotencyKey={newIdempotencyKey()}
    />
  );
}
