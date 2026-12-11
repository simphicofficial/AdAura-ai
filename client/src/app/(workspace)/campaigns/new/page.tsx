import type { Metadata } from "next";
import Link from "next/link";
import { FormMessage, PageHeader, PageTitle, SectionTitle } from "@/components/app/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader } from "@/components/ui/card";
import { CreateCampaignForm } from "@/features/campaigns/create-form";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { newIdempotencyKey } from "@/server/actions";
import { getAuthorizedApiClient, toFailure } from "@/server/api";
import { SparkleIcon } from "@/components/icons";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "New campaign" };

type SearchParams = Promise<{ occasion?: string }>;

const steps = [
  { title: "Campaign brief", detail: "Name the campaign and choose its objective, product and how it is shown." },
  { title: "Plan", detail: "AdAura drafts the audience, message, dates, posting cadence and budget for Facebook Feed." },
  { title: "Approve the plan", detail: "You review it, edit anything and approve that exact version." },
  { title: "Creative inputs", detail: "Add product images and, for an on-model campaign, a model and fitting." },
];

export default async function NewCampaignPage({ searchParams }: { searchParams: SearchParams }) {
  const { occasion } = await searchParams;
  const occasionRef = occasion && /^[0-9a-f-]{36}\|[0-9A-Za-z-]{1,40}$/i.test(occasion) ? occasion : undefined;

  let loaded;
  try {
    const client = await getAuthorizedApiClient();
    const [me, prefill, occasions] = await Promise.all([
      client.GET("/v1/me"),
      client.GET("/v1/campaigns/prefill"),
      occasionRef ? client.GET("/v1/occasions") : null,
    ]);
    loaded = { me, prefill, occasions };
  } catch {
    return (
      <>
        <PageTitle className="mb-6">New campaign</PageTitle>
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }

  const { me, prefill, occasions } = loaded;
  if (!me.data) {
    return (
      <>
        <PageTitle className="mb-6">New campaign</PageTitle>
        {routeFailure(toFailure(me.response.status, me.error))}
      </>
    );
  }
  const canCreate = me.data.capabilities.includes("edit_brand_and_drafts");
  const [occasionId] = occasionRef?.split("|") ?? [];
  const occasionName = occasions?.data?.occasions.find((o) => o.occasion_id === occasionId)?.name;

  return (
    <>
      <PageHeader
        eyebrow="Campaign desk"
        title="Create a campaign"
        description="Start with the essentials. AdAura fills in the rest using your brand and earlier campaigns."
      />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Card role="region" aria-labelledby="details-title" className="min-w-0">
          <CardHeader className="border-b">
            <SectionTitle id="details-title">Campaign details</SectionTitle>
            <CardAction>
              <Badge variant="info">
                <SparkleIcon aria-hidden="true" />
                Guided mode
              </Badge>
            </CardAction>
          </CardHeader>
          <CardContent>
            {!canCreate ? (
              <FormMessage tone="info" role="note">
                Only an Owner or Editor can create a campaign.
              </FormMessage>
            ) : !prefill.data ? (
              routeFailure(toFailure(prefill.response.status, prefill.error))
            ) : !prefill.data.brand_complete ? (
              <div className="grid justify-items-start gap-4">
                <FormMessage tone="error" role="alert">
                  Complete the brand profile before creating a campaign.
                </FormMessage>
                <Button asChild>
                  <Link href="/onboarding">Finish brand setup</Link>
                </Button>
              </div>
            ) : (
              <CreateCampaignForm
                prefill={prefill.data}
                idempotencyKey={newIdempotencyKey()}
                occasion={occasionRef}
                occasionName={occasionName}
              />
            )}
          </CardContent>
        </Card>
        <Card role="region" aria-labelledby="guide-title" className="bg-muted/40 lg:sticky lg:top-20">
          <CardHeader>
            <SectionTitle id="guide-title">What happens next</SectionTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <ol className="relative grid gap-5 text-sm">
              {steps.map((step, index) => (
                <li key={step.title} className="flex gap-3">
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-card text-xs font-semibold shadow-xs ring-1 ring-border">
                    {index + 1}
                  </span>
                  <span className="text-muted-foreground">
                    <strong className="font-medium text-foreground">{step.title}.</strong> {step.detail}
                  </span>
                </li>
              ))}
            </ol>
            <p className="rounded-lg bg-card p-3 text-sm text-muted-foreground ring-1 ring-border">
              Nothing is generated or published until you approve each step.
            </p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
