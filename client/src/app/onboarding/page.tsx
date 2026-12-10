import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BrandForm } from "@/features/brand/brand-form";
import { ReferencesPanel } from "@/features/brand/references-panel";
import { brandSteps, clampStep } from "@/features/brand/fields";
import { clerkConfigured } from "@/features/identity/clerk-config";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { getAuthorizedApiClient, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Brand setup" };

type SearchParams = Promise<{ step?: string; check?: string }>;

export default async function OnboardingPage({ searchParams }: { searchParams: SearchParams }) {
  if (!clerkConfigured()) redirect("/sign-in");
  const { userId, orgId, redirectToSignIn } = await auth({ treatPendingAsSignedOut: false });
  if (!userId) return redirectToSignIn();
  if (!orgId) redirect("/select-business");

  const { step: rawStep, check } = await searchParams;
  const stepId = clampStep(rawStep);

  let brand;
  try {
    const client = await getAuthorizedApiClient();
    brand = await client.GET("/v1/brand");
  } catch {
    return (
      <main className="setup-page">
        <WorkspaceProblem code="api_unavailable" />
      </main>
    );
  }
  if (!brand.data) {
    return <main className="setup-page">{routeFailure(toFailure(brand.response.status, brand.error))}</main>;
  }

  const profile = brand.data;
  // A Viewer cannot change the profile, and a finished one is edited on its own screen.
  if (!profile.can_edit || profile.is_complete) redirect(profile.is_complete ? "/brand" : "/desk");

  const section = brandSteps[stepId - 1];
  // The last step also collects optional competitor websites, saved by their own form.
  let references;
  if (stepId === brandSteps.length) {
    try {
      references = await (await getAuthorizedApiClient()).GET("/v1/brand/references");
    } catch {
      references = undefined;
    }
  }
  return (
    <div className="setup-layout">
      <aside className="setup-outline" aria-label="Brand setup steps">
        <Image src="/brand/adaura.svg" alt="AdAura" width={112} height={34} />
        <ol>
          {brandSteps.map((item) => (
            <li
              key={item.id}
              className={item.id === stepId ? "current" : item.id < stepId ? "done" : undefined}
              aria-current={item.id === stepId ? "step" : undefined}
            >
              <span aria-hidden="true">{item.id < stepId ? "✓" : item.id}</span>
              <Link href={`/onboarding?step=${item.id}`}>{item.title}</Link>
            </li>
          ))}
        </ol>
      </aside>
      <main className="setup-workspace">
        <header className="setup-header">
          <h1>Brand setup</h1>
          <Link className="text-link" href="/desk">
            Back to desk
          </Link>
        </header>
        <div className="card setup-sheet">
          <p className="wizard-progress">
            Step {stepId} of {brandSteps.length}
          </p>
          <h2>{section.title}</h2>
          <p className="setup-lead">{section.description}</p>
          <BrandForm
            key={`${stepId}-${profile.revision}`}
            mode="wizard"
            steps={[section]}
            values={profile.fields}
            revision={profile.revision}
            canEdit
            step={stepId}
            lastStep={stepId === brandSteps.length}
            highlightMissing={check ? profile.missing_fields : []}
          />
          <p className="setup-footnote">Saved to your business. Edit these details later in Brand profile.</p>
        </div>
        {references?.data && <ReferencesPanel data={references.data} />}
      </main>
    </div>
  );
}
