import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Eyebrow, PageTitle, SectionTitle } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { redirect } from "next/navigation";
import { BrandForm } from "@/features/brand/brand-form";
import { ReferencesPanel } from "@/features/brand/references-panel";
import { brandSteps, clampStep } from "@/features/brand/fields";
import { clerkConfigured } from "@/features/identity/clerk-config";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { getAuthorizedApiClient, toFailure } from "@/server/api";
import { BackIcon, CheckIcon } from "@/components/icons";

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
  return (
    <div className="grid min-h-svh lg:grid-cols-[18rem_minmax(0,1fr)]">
      <aside className="flex flex-col gap-8 bg-sidebar p-5 text-sidebar-foreground lg:sticky lg:top-0 lg:h-svh lg:p-7" aria-label="Brand setup steps">
        <Image src="/brand/adaura.svg" alt="AdAura" width={104} height={32} />
        <div className="hidden space-y-1 lg:block">
          <p className="text-base font-extrabold text-white">Set up your brand</p>
          <p className="text-xs text-sidebar-foreground/70">A few details so every campaign sounds and looks like you.</p>
        </div>
        <ol className="flex gap-1 overflow-x-auto lg:grid lg:gap-1">
          {brandSteps.map((item) => {
            const state = item.id === stepId ? "current" : item.id < stepId ? "done" : "next";
            return (
              <li key={item.id} aria-current={state === "current" ? "step" : undefined}>
                <Link
                  href={`/onboarding?step=${item.id}`}
                  className={cn(
                    "flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold whitespace-nowrap transition-colors hover:bg-white/10",
                    state === "current" && "bg-white text-foreground",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold ring-1",
                      state === "done" && "bg-sidebar-primary text-sidebar-primary-foreground ring-sidebar-primary",
                      state === "current" && "bg-sun text-foreground ring-sun",
                      state === "next" && "ring-sidebar-border",
                    )}
                  >
                    {state === "done" ? <CheckIcon className="size-3.5" /> : item.id}
                  </span>
                  {item.title}
                </Link>
              </li>
            );
          })}
        </ol>
      </aside>
      <main className="mx-auto grid w-full max-w-3xl content-start gap-6 px-5 py-8 md:px-10 md:py-12">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <PageTitle>Brand setup</PageTitle>
          <Button asChild variant="ghost" size="sm">
            <Link href="/desk">
              <BackIcon aria-hidden="true" />
              Back to desk
            </Link>
          </Button>
        </header>
        <Card>
          <CardHeader className="gap-3 border-b">
            <div className="flex items-center justify-between gap-3">
              <Eyebrow>
                Step {stepId} of {brandSteps.length}
              </Eyebrow>
              <Progress value={(stepId / brandSteps.length) * 100} className="h-2 w-32 bg-muted [&>*]:bg-sun" aria-hidden="true" />
            </div>
            <SectionTitle className="text-[1.375rem]">{section.title}</SectionTitle>
            <p className="text-sm text-muted-foreground">{section.description}</p>
          </CardHeader>
          <CardContent className="grid gap-4">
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
            <p className="text-xs text-muted-foreground">Saved to your business. Edit these details later in Brand profile.</p>
          </CardContent>
        </Card>
        {references?.data && <ReferencesPanel data={references.data} />}
      </main>
    </div>
  );
}
