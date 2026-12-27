import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { TwinLogo } from "@/components/brand/twin-logo";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { redirect } from "next/navigation";
import { BrandForm, wizardFormId } from "@/features/brand/brand-form";
import { ReferencesPanel } from "@/features/brand/references-panel";
import { brandSteps, clampStep } from "@/features/brand/fields";
import { clerkConfigured } from "@/features/identity/clerk-config";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { getAuthorizedApiClient, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Brand setup" };

const headings = {
  1: ["Tell us about your", "brand."],
  2: ["Who should your ads", "reach?"],
  3: ["How should it look and", "sound?"],
  4: ["Plan your", "budget."],
} as const;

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
      <main className="p-6 md:p-12">
        <WorkspaceProblem code="api_unavailable" />
      </main>
    );
  }
  if (!brand.data) {
    return <main className="p-6 md:p-12">{routeFailure(toFailure(brand.response.status, brand.error))}</main>;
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
  const [lead, accent] = headings[stepId];
  return (
    <div className="flex min-h-svh flex-col overflow-x-clip bg-[linear-gradient(180deg,var(--accent-tint),white_320px)] bg-no-repeat">
      <header className="sticky top-0 z-20 flex min-h-19 items-center justify-between gap-3 bg-white px-5 md:px-[5vw]">
        <TwinLogo href="/desk" />
        <div className="flex items-center gap-3 text-[0.8125rem] sm:gap-6">
          <Button type="submit" form={wizardFormId} name="intent" value="skip" variant="link" className="h-auto px-0 text-muted-foreground" formNoValidate>
            Save and finish later
          </Button>
          <span className="font-semibold whitespace-nowrap sm:border-l sm:border-border sm:pl-6">
            Step {stepId} of {brandSteps.length}
          </span>
        </div>
        <Progress
          value={(stepId / brandSteps.length) * 100}
          aria-label="Brand setup progress"
          className="absolute inset-x-0 bottom-0 h-[3px] rounded-none bg-bright-snow [&>*]:bg-crimson-carrot"
        />
      </header>
      <main className="mx-auto flex w-full max-w-180 flex-1 flex-col gap-8 px-5 pt-10 md:pt-14">
        <div>
          <p className="text-sm font-semibold text-muted-foreground">{section.title}</p>
          <h1 className="mt-1 text-[clamp(1.75rem,3vw,2.25rem)] leading-tight font-semibold tracking-tight">
            {lead} <em className="display-accent">{accent}</em>
          </h1>
          <p className="mt-2 text-[0.9375rem] text-muted-foreground">{section.description} Your answers are saved to your business.</p>
        </div>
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
        {references?.data && (
          <div className="pb-10">
            <ReferencesPanel data={references.data} />
          </div>
        )}
      </main>
    </div>
  );
}
