import type { Metadata } from "next";
import { BrandForm } from "@/features/brand/brand-form";
import { ReferencesPanel } from "@/features/brand/references-panel";
import { brandSteps, labelOf } from "@/features/brand/fields";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { getAuthorizedApiClient, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Brand profile" };

const stateLabel = { not_started: "Not started", deferred: "In progress", complete: "Complete" } as const;

export default async function BrandPage() {
  let brand, references;
  try {
    const client = await getAuthorizedApiClient();
    [brand, references] = await Promise.all([client.GET("/v1/brand"), client.GET("/v1/brand/references")]);
  } catch {
    return (
      <>
        <h1>Brand profile</h1>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }
  if (!brand.data) {
    return (
      <>
        <h1>Brand profile</h1>
        {routeFailure(toFailure(brand.response.status, brand.error))}
      </>
    );
  }

  const profile = brand.data;
  const name = profile.fields.brand_name || "Your brand";
  return (
    <>
      <p className="eyebrow">{stateLabel[profile.setup_state]}</p>
      <h1>{name}</h1>
      <div className="brand-layout">
        <aside className="card brand-summary" aria-labelledby="summary-title">
          <h2 id="summary-title">Brand snapshot</h2>
          <dl>
            <div>
              <dt>Category</dt>
              <dd>{profile.fields.fashion_category || "Not set"}</dd>
            </div>
            <div>
              <dt>Voice</dt>
              <dd>{profile.fields.brand_voice || "Not set"}</dd>
            </div>
            <div>
              <dt>Copy language</dt>
              <dd>{languageName(profile.fields.copy_language)}</dd>
            </div>
            <div>
              <dt>Monthly budget</dt>
              <dd>{profile.fields.monthly_budget ? Number(profile.fields.monthly_budget).toLocaleString("en") : "Not set"}</dd>
            </div>
            <div>
              <dt>Version</dt>
              <dd>{profile.version === 0 ? "Not saved yet" : `v${profile.version}`}</dd>
            </div>
          </dl>
          {profile.missing_fields.length > 0 && (
            <p className="setup-missing">Still needed: {profile.missing_fields.map(labelOf).join(", ")}.</p>
          )}
          <p>Changes apply to campaigns created afterwards. Earlier campaigns keep the brand details they started with.</p>
        </aside>
        <section className="card brand-editor" aria-label="Edit brand profile">
          <BrandForm
            mode="editor"
            steps={brandSteps}
            values={profile.fields}
            revision={profile.revision}
            canEdit={profile.can_edit}
            highlightMissing={[]}
          />
        </section>
      </div>
      {/* References are optional context: if they cannot be read, the profile still works. */}
      {references.data && <ReferencesPanel data={references.data} />}
    </>
  );
}

function languageName(value: string | null | undefined) {
  return { english: "English", urdu: "Urdu", roman_urdu: "Roman Urdu" }[value ?? ""] ?? "Not set";
}
