import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { FormMessage } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { briefCard } from "@/features/campaigns/brief-sections";
import { NewCampaignForm, NewCampaignHeading } from "@/features/campaigns/create-form";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { categoryFor } from "@/features/overview/categories";
import { newIdempotencyKey } from "@/server/actions";
import { getAuthorizedApiClient, getMe, toFailure } from "@/server/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "New campaign" };

type SearchParams = Promise<{ occasion?: string }>;

/** The heading with a message in place of the form. */
function Blocked({ children }: { children: ReactNode }) {
  return (
    <div className="grid gap-6">
      <NewCampaignHeading />
      {children}
    </div>
  );
}

export default async function NewCampaignPage({ searchParams }: { searchParams: SearchParams }) {
  const { occasion } = await searchParams;
  const occasionRef = occasion && /^[0-9a-f-]{36}\|[0-9A-Za-z-]{1,40}$/i.test(occasion) ? occasion : undefined;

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
        <div className={`${briefCard} grid justify-items-start gap-4`}>
          <FormMessage tone="error" role="alert">
            Complete the brand profile before creating a campaign.
          </FormMessage>
          <Button asChild>
            <Link href="/onboarding">Finish brand setup</Link>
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
      occasion={upcoming?.some((o) => `${o.occasion_id}|${o.occurrence}` === occasionRef) ? occasionRef : undefined}
      category={categoryFor(brand.data?.fields.fashion_category)}
    />
  );
}
