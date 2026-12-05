import Link from "next/link";
import type { OccurrenceOut } from "@/features/shared/api-types";
import { daysLabel, formatDay } from "@/features/shared/format";
import { kindLabel, refOf } from "./calendar-parts";
import { OverrideForm, RemoveOccasionForm } from "./forms";
import { regionNames } from "./month";

/** The selected occasion: date, days left, timing advice and hashtags (FR-034–037). */
export function TimingPanel({ occasion, region, canEdit }: { occasion: OccurrenceOut | undefined; region: string; canEdit: boolean }) {
  return (
    <section className="proposal-panel timing-panel" aria-labelledby="timing-panel-title">
      <div className="card-head">
        <h2 id="timing-panel-title">Your timing plan</h2>
        {occasion && <span className="status-badge status-pending">{daysLabel(occasion.days_remaining)}</span>}
      </div>
      {!occasion ? (
        <p>Select an occasion to see when to start and how often to post.</p>
      ) : (
        <>
          <p className="eyebrow">Selected occasion</p>
          <h3 className="timing-name">{occasion.name}</h3>
          <p>
            {formatDay(occasion.date)}
            {occasion.end_date ? ` – ${formatDay(occasion.end_date)}` : ""} · {regionNames[region] ?? region} · {kindLabel(occasion)}
          </p>
          {occasion.estimated_date && (
            <p className="estimate-note">
              {occasion.source === "override"
                ? `Estimated ${formatDay(occasion.estimated_date)}. Your business plans for ${formatDay(occasion.date)}.`
                : `Estimated date. Calculated with the ${occasion.method ?? "configured"} calendar.`}
            </p>
          )}
          {occasion.note && <p>{occasion.note}</p>}

          {occasion.timing ? (
            <>
              <dl className="facts">
                <div>
                  <dt>Suggested start</dt>
                  <dd>Start {formatDay(occasion.timing.suggested_start)}</dd>
                </div>
                <div>
                  <dt>Cadence</dt>
                  <dd>{occasion.timing.ads_per_week} ads per week</dd>
                </div>
                <div>
                  <dt>Tone</dt>
                  <dd>{occasion.timing.tone}</dd>
                </div>
              </dl>
              {occasion.timing.compressed && <p className="estimate-note">Less time than usual: the plan is shortened.</p>}
              <ol className="timing-phases">
                {occasion.timing.phases.map((phase) => (
                  <li key={`${phase.on}-${phase.label}`}>
                    <p className="eyebrow">
                      {phase.label} · {formatDay(phase.on)}
                    </p>
                    <p>{phase.focus}</p>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p>This occasion has passed or is under way, so no timing plan is suggested.</p>
          )}

          {occasion.hashtags.length > 0 && (
            <>
              <p className="eyebrow">Suggested hashtags</p>
              <ul className="chips" aria-label="Hashtags">
                {occasion.hashtags.map((tag) => (
                  <li key={tag}>{tag}</li>
                ))}
              </ul>
            </>
          )}

          {canEdit && occasion.timing && (
            <Link className="button-link inverse" href={`/campaigns/new?occasion=${encodeURIComponent(refOf(occasion))}`}>
              Plan this campaign
            </Link>
          )}
          {canEdit && occasion.adjustable && <OverrideForm key={`${refOf(occasion)}-${occasion.date}`} occasion={occasion} />}
          {canEdit && occasion.custom && <RemoveOccasionForm occasionId={occasion.occasion_id} />}
        </>
      )}
    </section>
  );
}
