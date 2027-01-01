import { Setup } from "./setup-form";
import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { toSetupValues } from "@/features/brand/setup";
import { clerkConfigured } from "@/features/identity/clerk-config";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { SessionMissing } from "@/features/identity/session-missing";
import { getAuthorizedApiClient, toFailure } from "@/server/api";
import { isNewcomer } from "@/server/newcomer";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Set up your workspace" };

type Search = Promise<{ resume?: string }>;

export default async function OnboardingPage({ searchParams }: { searchParams: Search }) {
  if (!clerkConfigured()) redirect("/sign-in");
  const { userId, orgId } = await auth({ treatPendingAsSignedOut: false });
  if (!userId) return <SessionMissing />;
  // Somebody new has no business yet: the setup creates it.
  if (!orgId) {
    if (!(await isNewcomer(userId))) redirect("/select-business");
    return <Setup userId={userId} business={null} values={{}} revision={0} startAt={0} />;
  }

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

  if (!brand.data.can_edit) redirect("/desk");

  const { resume } = await searchParams;
  // A finished profile is changed on its own page.
  if (resume && brand.data.setup_state === "complete") redirect("/brand");

  return (
    <Setup
      userId={userId}
      business={orgId}
      // Signing in leads here too: a business that has started its setup opens on the dashboard, unless its setup was asked for.
      toDashboard={brand.data.setup_state !== "not_started" && !resume}
      values={toSetupValues(brand.data.fields)}
      revision={brand.data.revision}
      startAt={Math.min(Math.max((brand.data.return_step ?? 1) - 1, 0), 2)}
    />
  );
}
