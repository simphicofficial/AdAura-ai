import { SetupPreview } from "./setup-preview";
import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { clerkConfigured } from "@/features/identity/clerk-config";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { getAuthorizedApiClient, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Set up your workspace" };

export default async function OnboardingPage() {
  if (!clerkConfigured()) redirect("/sign-in");
  const { userId, orgId, redirectToSignIn } = await auth({ treatPendingAsSignedOut: false });
  if (!userId) return redirectToSignIn();
  if (!orgId) redirect("/select-business");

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

  // The API still has the four-step brand contract. Never submit preview fields to it.
  const scope = [userId, orgId].join(":");
  return <SetupPreview key={scope} storageKey={`adaura-setup-v1:${scope}`} />;
}
