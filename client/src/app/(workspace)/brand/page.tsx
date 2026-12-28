import "./brand.css";
import { redirect } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "@/components/app/page";
import { CardSkeleton } from "@/components/app/skeletons";
import { BrandEditor } from "@/features/brand/brand-editor";
import { ReferencesPanel } from "@/features/brand/references-panel";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { getAuthorizedApiClient, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Brand profile" };

export default async function BrandPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { userId, orgId, redirectToSignIn } = await auth({ treatPendingAsSignedOut: false });
  if (!userId) return redirectToSignIn();
  if (!orgId) redirect("/select-business");
  const scope = userId + ":" + orgId;
  const { tab } = await searchParams;
  let brand;
  try {
    const client = await getAuthorizedApiClient();
    brand = await client.GET("/v1/brand");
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
  return (
    <BrandEditor
      key={scope}
      scope={scope}
      values={profile.fields}
      revision={profile.revision}
      canEdit={profile.can_edit}
      initialTab={tab}
      references={
        /* References are optional context: they load on their own and never hold up the profile. */
        <Suspense fallback={<CardSkeleton lines={5} />}>
          <References scope={scope} />
        </Suspense>
      }
    />
  );
}

async function References({ scope }: { scope: string }) {
  let data = null;
  try {
    const client = await getAuthorizedApiClient();
    data = (await client.GET("/v1/brand/references")).data ?? null;
  } catch {
    // References are optional: the profile stays usable without them.
  }
  return data ? <ReferencesPanel data={data} scope={scope} /> : <p role="alert">Competitor references are unavailable. Reload to try again.</p>;
}
