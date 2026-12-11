import type { Metadata } from "next";
import { Facts, PageHeader, PageTitle, SectionTitle, StatusBadge } from "@/components/app/page";
import { WarningIcon } from "@/components/icons";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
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
        <PageTitle className="mb-6">Brand profile</PageTitle>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }
  if (!brand.data) {
    return (
      <>
        <PageTitle className="mb-6">Brand profile</PageTitle>
        {routeFailure(toFailure(brand.response.status, brand.error))}
      </>
    );
  }

  const profile = brand.data;
  const name = profile.fields.brand_name || "Your brand";
  const stateStatus = { not_started: "draft", deferred: "pending", complete: "ready" }[profile.setup_state];
  return (
    <>
      <PageHeader
        eyebrow="Brand profile"
        title={name}
        description="The details every campaign starts from: what you sell, who you sell to and how you sound."
        actions={<StatusBadge status={stateStatus}>{stateLabel[profile.setup_state]}</StatusBadge>}
      />
      <div className="grid items-start gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <Card role="complementary" aria-labelledby="summary-title" className="lg:sticky lg:top-24">
          <div className="mx-(--card-spacing) -mt-1 flex h-24 items-end gap-1.5 overflow-hidden rounded-2xl p-1.5" aria-hidden="true">
            <span className="h-full flex-[2] rounded-xl" style={{ background: profile.fields.accent_color || "var(--foreground)" }} />
            <span className="h-full flex-1 rounded-xl bg-sun" />
            <span className="h-full flex-1 rounded-xl bg-stage-approval" />
            <span className="h-full flex-1 rounded-xl bg-stage-brief" />
          </div>
          <CardHeader>
            <SectionTitle id="summary-title">Brand snapshot</SectionTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Facts
              items={[
                { label: "Category", value: profile.fields.fashion_category || "Not set" },
                { label: "Voice", value: profile.fields.brand_voice || "Not set" },
                { label: "Copy language", value: languageName(profile.fields.copy_language) },
                {
                  label: "Monthly budget",
                  value: profile.fields.monthly_budget ? Number(profile.fields.monthly_budget).toLocaleString("en") : "Not set",
                },
                { label: "Version", value: profile.version === 0 ? "Not saved yet" : `v${profile.version}` },
              ]}
            />
            {profile.missing_fields.length > 0 && (
              <p className="flex items-start gap-2 rounded-xl bg-stage-creative px-3.5 py-3 text-sm font-medium text-stage-creative-ink">
                <WarningIcon className="mt-0.5 size-4 shrink-0" />
                Still needed: {profile.missing_fields.map(labelOf).join(", ")}.
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              Changes apply to campaigns created afterwards. Earlier campaigns keep the brand details they started with.
            </p>
          </CardContent>
        </Card>
        <div className="grid min-w-0 gap-6">
          <Card role="region" aria-label="Edit brand profile">
            <CardContent>
              <BrandForm
                mode="editor"
                steps={brandSteps}
                values={profile.fields}
                revision={profile.revision}
                canEdit={profile.can_edit}
                highlightMissing={[]}
              />
            </CardContent>
          </Card>
          {/* References are optional context: if they cannot be read, the profile still works. */}
          {references.data && <ReferencesPanel data={references.data} />}
        </div>
      </div>
    </>
  );
}

function languageName(value: string | null | undefined) {
  return { english: "English", urdu: "Urdu", roman_urdu: "Roman Urdu" }[value ?? ""] ?? "Not set";
}
