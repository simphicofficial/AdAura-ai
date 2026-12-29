import { RESUME_SETUP } from "@/features/brand/setup";
import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { FormMessage } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { offeredOccasion } from "@/features/campaigns/brief";
import { NewCampaignForm, NewCampaignHeading } from "@/features/campaigns/create-form";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { categoryFor } from "@/features/overview/categories";
import { todayInPakistan } from "@/features/shared/format";
import { newIdempotencyKey } from "@/server/actions";
import { getAuthorizedApiClient, getMe, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "New campaign" };

type SearchParams = Promise<{ occasion?: string }>;

/** The heading with a message in place of the form. */
function Blocked({ children }: { children: ReactNode }) {
  return (
    <div className="builder">
      <header>
        <NewCampaignHeading />
      </header>
      {children}
    </div>
  );
}

export default async function NewCampaignPage({ searchParams }: { searchParams: SearchParams }) {
  const { occasion } = await searchParams;

  let loaded;
  try {
    const client = await getAuthorizedApiClient();
    const [me, prefill, occasions, brand] = await Promise.all([
      getMe(),
      client.GET("/v1/campaigns/prefill"),
      client.GET("/v1/occasions"),
      client.GET("/v1/brand"),
    ]);
    loaded = { me, prefill, occasions, brand };
  } catch {
    return (
      <Blocked>
        <WorkspaceProblem code="api_unavailable" />
      </Blocked>
    );
  }

  const { me, prefill, occasions, brand } = loaded;
  if (!me.data) return <Blocked>{routeFailure(toFailure(me.response.status, me.error))}</Blocked>;
  if (!me.data.capabilities.includes("edit_brand_and_drafts")) {
    return (
      <Blocked>
        <FormMessage tone="info" role="note">
          Only an Owner or Editor can create a campaign.
        </FormMessage>
      </Blocked>
    );
  }
  if (!prefill.data) return <Blocked>{routeFailure(toFailure(prefill.response.status, prefill.error))}</Blocked>;
  if (!prefill.data.brand_complete) {
    return (
      <Blocked>
        <div className="panel grid justify-items-start gap-4">
          <FormMessage tone="error" role="alert">
            Complete the brand profile before creating a campaign.
          </FormMessage>
          <Button asChild>
            <Link href={RESUME_SETUP}>Finish brand setup</Link>
          </Button>
        </div>
      </Blocked>
    );
  }

  const { orgId } = await auth();
  const upcoming = occasions.data?.occasions ?? null;
  return (
    <NewCampaignForm
      // A brief typed for one business must not be saved in another.
      key={orgId}
      prefill={prefill.data}
      idempotencyKey={newIdempotencyKey()}
      planIdempotencyKey={newIdempotencyKey()}
      occasions={upcoming}
      occasion={offeredOccasion(upcoming, occasion)}
      category={categoryFor(brand.data?.fields.fashion_category)}
      today={todayInPakistan()}
      audience={brand.data?.fields.target_audience ?? ""}
    />
  );
}
