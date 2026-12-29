import { Eyebrow, Facts } from "@/components/app/page";
import { Badge } from "@/components/ui/badge";
import type { OccurrenceOut } from "@/features/shared/api-types";
import { daysLabel, formatDay } from "@/features/shared/format";
import { kindLabel } from "./calendar-model";
import { OverrideForm, RemoveOccasionForm } from "./forms";
import { regionNames } from "./month";
import { PlanCampaignLink } from "./plan-campaign-link";

const notice = "rounded-lg bg-bright-snow px-3 py-2";

/** One occasion inside the calendar's dialog: date, days left, timing advice and hashtags (FR-034–037, FR-039). */
export function TimingPanel({ occasion, region, canEdit }: { occasion: OccurrenceOut; region: string; canEdit: boolean }) {
  const { timing } = occasion;
  return (
    <section className="ca-panel" aria-label="Your timing plan">
      <div className="ca-desc">
        <div className="ca-row">
          <h2>{occasion.name}</h2>
          <small>{daysLabel(occasion.days_remaining)}</small>
        </div>
        <p>
          {formatDay(occasion.date)}
          {occasion.end_date ? ` – ${formatDay(occasion.end_date)}` : ""} · {regionNames[region] ?? region} · {kindLabel(occasion)}
        </p>
      </div>
      {occasion.estimated_date && (
        <p className={notice}>
          {occasion.source === "override"
            ? `Estimated ${formatDay(occasion.estimated_date)}. Your business plans for ${formatDay(occasion.date)}.`
            : `Estimated date. Calculated with the ${occasion.method ?? "configured"} calendar.`}
        </p>
      )}
      {occasion.note && <p>{occasion.note}</p>}
      {timing ? (
        <>
          <Facts
            items={[
              { label: "Suggested start", value: `Start ${formatDay(timing.suggested_start)}` },
              { label: "Cadence", value: `${timing.ads_per_week} ads per week` },
              { label: "Tone", value: timing.tone },
            ]}
          />
          {timing.compressed && <p className={notice}>Less time than usual: the plan is shortened.</p>}
          <ol className="grid gap-3 border-l pl-4">
            {timing.phases.map((phase) => (
              <li key={`${phase.on}-${phase.label}`} className="relative before:absolute before:top-1.5 before:-left-[1.3rem] before:size-2 before:rounded-full before:bg-crimson-carrot">
                <small>
                  {phase.label} · {formatDay(phase.on)}
                </small>
                <p>{phase.focus}</p>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p>This occasion has passed or is under way, so no timing plan is suggested.</p>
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
      {canEdit && timing && <PlanCampaignLink occasion={occasion} className="cm-primary" />}
      {canEdit && occasion.adjustable && <OverrideForm key={occasion.date} occasion={occasion} />}
      {canEdit && occasion.custom && <RemoveOccasionForm occasionId={occasion.occasion_id} />}
    </section>
  );
}
