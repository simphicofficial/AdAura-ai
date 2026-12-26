import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader, PageTitle } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { MonthGrid, OccasionList, refOf } from "@/features/occasions/calendar-parts";
import { AddOccasionForm, SettingsForm } from "@/features/occasions/forms";
import { monthBounds, regionNames, shiftMonth } from "@/features/occasions/month";
import { TimingPanel } from "@/features/occasions/timing-panel";
import { newIdempotencyKey } from "@/server/actions";
import { getAuthorizedApiClient, getMe, toFailure } from "@/server/api";
import { BellIcon } from "@/components/icons";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Occasion calendar" };

// `occasion` and `occurrence` come from links in notices and emails.
type SearchParams = Promise<{ month?: string; region?: string; selected?: string; occasion?: string; occurrence?: string }>;
type Region = "PK" | "IN" | "BD";

export default async function OccasionsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const region = params.region && params.region in regionNames ? (params.region as Region) : undefined;
  const askedMonth = params.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : undefined;

  const wanted = params.selected ?? (params.occasion ? `${params.occasion}|${params.occurrence}` : undefined);

  let loaded;
  try {
    const client = await getAuthorizedApiClient();
    const monthOf = (m: string) => {
      const bounds = monthBounds(m);
      return client.GET("/v1/occasions", { params: { query: { region, from: bounds.from, to: bounds.to } } });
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
      <PageHeader
        title="Occasion calendar"
        actions={canEdit && <AddOccasionForm idempotencyKey={newIdempotencyKey()} />}
      />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="grid min-w-0 gap-6">
          <Card role="region" aria-labelledby="month-title" className="min-w-0">
            <CardContent className="grid gap-4">
              <form method="get" action="/occasions" className="flex flex-wrap items-center justify-end gap-2 text-sm">
                <input type="hidden" name="month" value={month} />
                <label htmlFor="region-filter" className="font-medium">
                  Show occasions for
                </label>
                <NativeSelect id="region-filter" name="region" defaultValue={shownRegion} size="sm" className="w-40">
                  {Object.entries(regionNames).map(([code, name]) => (
                    <NativeSelectOption key={code} value={code}>
                      {name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <Button type="submit" variant="outline" size="sm">
                  Show
                </Button>
              </form>
              <MonthGrid
                month={month}
                today={page.today}
                occasions={inMonth.data?.occasions ?? []}
                hrefFor={hrefFor}
                previous={shiftMonth(month, -1)}
                next={shiftMonth(month, 1)}
              />
            </CardContent>
          </Card>
          <OccasionList occasions={occasions} hrefFor={hrefFor} selected={selected ? refOf(selected) : undefined} />
        </div>
        <div className="grid min-w-0 gap-6 xl:sticky xl:top-20">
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
