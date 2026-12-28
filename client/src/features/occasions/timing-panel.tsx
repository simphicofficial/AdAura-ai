import Link from "next/link";
import { DecisionPanel, Eyebrow, Facts } from "@/components/app/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { OccurrenceOut } from "@/features/shared/api-types";
import { daysLabel, formatDay } from "@/features/shared/format";
import { kindLabel, refOf } from "./calendar-parts";
import { OverrideForm, RemoveOccasionForm } from "./forms";
import { regionNames } from "./month";
import { OccasionIcon } from "@/components/icons";

/** The selected occasion: date, days left, timing advice and hashtags (FR-034–037). */
export function TimingPanel({ occasion, region, canEdit }: { occasion: OccurrenceOut | undefined; region: string; canEdit: boolean }) {
  return (
    <DecisionPanel light aria-labelledby="timing-panel-title">
      <div className="flex items-center justify-between gap-3">
        <h2 id="timing-panel-title" className="flex items-center gap-2 text-base font-semibold">
          <OccasionIcon className="size-4 text-rusty-spice" aria-hidden="true" />
          Your timing plan
        </h2>
        {occasion && <Badge className="border-panel-accent/30 bg-panel-accent/15 text-rusty-spice">{daysLabel(occasion.days_remaining)}</Badge>}
      </div>
      {!occasion ? (
        <p className="text-sm text-muted-foreground">Select an occasion to see when to start and how often to post.</p>
      ) : (
        <>
          <div className="space-y-1">
            <Eyebrow className="text-muted-foreground">Selected occasion</Eyebrow>
            <h3 className="text-2xl font-semibold tracking-tight">{occasion.name}</h3>
            <p className="text-sm text-muted-foreground">
              {formatDay(occasion.date)}
              {occasion.end_date ? ` – ${formatDay(occasion.end_date)}` : ""} · {regionNames[region] ?? region} · {kindLabel(occasion)}
            </p>
          </div>
          {occasion.estimated_date && (
            <p className="rounded-lg bg-card px-3 py-2 text-sm text-muted-foreground ring-1 ring-border">
              {occasion.source === "override"
                ? `Estimated ${formatDay(occasion.estimated_date)}. Your business plans for ${formatDay(occasion.date)}.`
                : `Estimated date. Calculated with the ${occasion.method ?? "configured"} calendar.`}
            </p>
          )}
          {occasion.note && <p className="text-sm text-muted-foreground">{occasion.note}</p>}

          {occasion.timing ? (
            <>
              <Facts
                items={[
                  { label: "Suggested start", value: `Start ${formatDay(occasion.timing.suggested_start)}` },
                  { label: "Cadence", value: `${occasion.timing.ads_per_week} ads per week` },
                  { label: "Tone", value: occasion.timing.tone },
                ]}
              />
              {occasion.timing.compressed && (
                <p className="rounded-lg bg-card px-3 py-2 text-sm text-muted-foreground ring-1 ring-border">
                  Less time than usual: the plan is shortened.
                </p>
              )}
              <ol className="grid gap-3 border-l border-border pl-4">
                {occasion.timing.phases.map((phase) => (
                  <li key={`${phase.on}-${phase.label}`} className="relative text-sm before:absolute before:top-1.5 before:-left-[1.3rem] before:size-2 before:rounded-full before:bg-panel-accent">
                    <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                      {phase.label} · {formatDay(phase.on)}
                    </p>
                    <p>{phase.focus}</p>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">This occasion has passed or is under way, so no timing plan is suggested.</p>
          )}

          {occasion.hashtags.length > 0 && (
            <div className="space-y-2">
              <Eyebrow className="text-muted-foreground">Suggested hashtags</Eyebrow>
              <ul className="flex flex-wrap gap-1.5" aria-label="Hashtags">
                {occasion.hashtags.map((tag) => (
                  <li key={tag}>
                    <Badge className="border-border bg-card text-foreground">{tag}</Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {canEdit && occasion.timing && (
            <Button asChild variant="default" size="lg">
              <Link href={`/campaigns/new?occasion=${encodeURIComponent(refOf(occasion))}`}>Plan this campaign</Link>
            </Button>
          )}
          {canEdit && occasion.adjustable && <OverrideForm key={`${refOf(occasion)}-${occasion.date}`} occasion={occasion} />}
          {canEdit && occasion.custom && <RemoveOccasionForm occasionId={occasion.occasion_id} />}
        </>
      )}
    </DecisionPanel>
  );
}
