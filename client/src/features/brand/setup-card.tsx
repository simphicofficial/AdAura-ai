import Link from "next/link";
import type { components } from "@/server/api-schema";
import { brandSteps, labelOf } from "./fields";

type Brand = components["schemas"]["BrandResponse"];

/** The desk's setup tracker for the brand profile: start, resume or review (FR-016). */
export function SetupCard({ brand, outcome }: { brand: Brand; outcome?: string }) {
  const resumeStep = brand.return_step ?? 1;
  const total = brandSteps.flatMap((step) => step.fields).filter((field) => field.name !== "accent_color").length;
  const done = total - brand.missing_fields.length;

  return (
    <section className="card setup-card" aria-labelledby="setup-title">
      <p className="eyebrow">Setup</p>
      <h2 id="setup-title">Brand profile</h2>
      {outcome === "deferred" && (
        <p className="form-message success" role="status">
          Progress saved. You can pick up where you left off.
        </p>
      )}
      {outcome === "complete" && (
        <p className="form-message success" role="status">
          Brand profile complete. New campaigns will use it.
        </p>
      )}

      {brand.is_complete ? (
        <>
          <p>
            Complete. Campaigns you create from now on start from this profile; earlier campaigns
            keep the brand details they were created with.
          </p>
          <Link className="button-link secondary" href="/brand">
            Review brand profile
          </Link>
        </>
      ) : (
        <>
          <p>
            {brand.setup_state === "not_started"
              ? "Tell us about your brand so campaigns sound and look like it."
              : `${done} of ${total} required details saved.`}{" "}
            {brand.missing_fields.length > 0 && brand.setup_state !== "not_started" && (
              <span className="setup-missing">
                Still needed: {brand.missing_fields.map(labelOf).join(", ")}.
              </span>
            )}
          </p>
          {brand.can_edit ? (
            <Link className="button-link" href={`/onboarding?step=${resumeStep}`}>
              {brand.setup_state === "not_started" ? "Start brand setup" : "Resume brand setup"}
            </Link>
          ) : (
            <p>An Owner or Editor needs to finish the brand setup.</p>
          )}
        </>
      )}
    </section>
  );
}
