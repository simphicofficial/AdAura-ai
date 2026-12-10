import type { Metadata } from "next";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { MonthGrid, OccasionList, refOf } from "@/features/occasions/calendar-parts";
import { AddOccasionForm, SettingsForm } from "@/features/occasions/forms";
import { monthBounds, regionNames, shiftMonth } from "@/features/occasions/month";
import { TimingPanel } from "@/features/occasions/timing-panel";
import { newIdempotencyKey } from "@/server/actions";
import { getAuthorizedApiClient, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Occasion calendar" };

type SearchParams = Promise<{ month?: string; region?: string; selected?: string }>;
type Region = "PK" | "IN" | "BD";

export default async function OccasionsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const region = params.region && params.region in regionNames ? (params.region as Region) : undefined;
  const askedMonth = params.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : undefined;

  let loaded;
  try {
    const client = await getAuthorizedApiClient();
    const [me, settings, ahead] = await Promise.all([
      client.GET("/v1/me"),
      client.GET("/v1/business"),
      client.GET("/v1/occasions", { params: { query: { region } } }),
    ]);
    const month = askedMonth ?? ahead.data?.today.slice(0, 7) ?? new Date().toISOString().slice(0, 7);
    const bounds = monthBounds(month);
    const inMonth = await client.GET("/v1/occasions", { params: { query: { region, from: bounds.from, to: bounds.to } } });
    loaded = { me, settings, ahead, inMonth, month };
  } catch {
    return (
      <>
        <h1>Occasion calendar</h1>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }

  const { me, settings, ahead, inMonth, month } = loaded;
  if (!me.data || !ahead.data) {
    return (
      <>
        <h1>Occasion calendar</h1>
        {routeFailure(me.data ? toFailure(ahead.response.status, ahead.error) : toFailure(me.response.status, me.error))}
      </>
    );
  }

  const canEdit = me.data.capabilities.includes("edit_brand_and_drafts");
  const isOwner = me.data.role === "owner";
  const page = ahead.data;
  const shownRegion = page.region;
  const occasions = page.occasions;
  const selected =
    occasions.find((o) => refOf(o) === params.selected) ??
    inMonth.data?.occasions.find((o) => refOf(o) === params.selected) ??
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
      <div className="page-heading">
        <div>
          <h1>Occasion calendar</h1>
          <p className="muted">Plan campaigns around collections, launches and regional occasions.</p>
        </div>
        {canEdit && <AddOccasionForm idempotencyKey={newIdempotencyKey()} />}
      </div>

      <div className="calendar-layout">
        <div className="calendar-main">
          <section className="card" aria-labelledby="month-title">
            <form method="get" action="/occasions" className="region-filter">
              <input type="hidden" name="month" value={month} />
              <label htmlFor="region-filter">Show occasions for</label>
              <select id="region-filter" name="region" defaultValue={shownRegion}>
                {Object.entries(regionNames).map(([code, name]) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </select>
              <button type="submit" className="secondary small">
                Show
              </button>
            </form>
            <MonthGrid
              month={month}
              today={page.today}
              occasions={inMonth.data?.occasions ?? []}
              hrefFor={hrefFor}
              previous={shiftMonth(month, -1)}
              next={shiftMonth(month, 1)}
            />
          </section>
          <OccasionList occasions={occasions} hrefFor={hrefFor} selected={selected ? refOf(selected) : undefined} />
        </div>
        <div className="calendar-side">
          <TimingPanel occasion={selected} region={shownRegion} canEdit={canEdit} />
          <section className="brand-note" aria-label="Occasion reminders">
            <p>
              <strong>Occasion reminders.</strong> Relevant occasions appear in your notifications within 14 days. Lunar dates
              remain estimates and can be adjusted.
            </p>
          </section>
          {isOwner && settings.data && <SettingsForm settings={settings.data} />}
        </div>
      </div>
    </>
  );
}
