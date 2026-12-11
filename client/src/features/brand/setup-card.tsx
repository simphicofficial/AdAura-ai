import Link from "next/link";
import { Eyebrow, FormMessage, SectionTitle } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import type { components } from "@/server/api-schema";
import { brandSteps, labelOf } from "./fields";
import { SparkleIcon } from "@/components/icons";

type Brand = components["schemas"]["BrandResponse"];

/** The desk's setup tracker for the brand profile: start, resume or review (FR-016). */
export function SetupCard({ brand, outcome }: { brand: Brand; outcome?: string }) {
  const resumeStep = brand.return_step ?? 1;
  const total = brandSteps.flatMap((step) => step.fields).filter((field) => field.name !== "accent_color").length;
  const done = total - brand.missing_fields.length;

  return (
    <Card role="region" aria-labelledby="setup-title" className="mb-6 overflow-hidden">
      <CardContent className="flex flex-col gap-5 md:flex-row md:items-center">
        <span className="hidden size-11 shrink-0 place-items-center rounded-xl bg-accent text-accent-foreground md:grid" aria-hidden="true">
          <SparkleIcon className="size-5" />
        </span>
        <div className="min-w-0 flex-1 space-y-2">
          <Eyebrow>Setup</Eyebrow>
          <SectionTitle id="setup-title">Brand profile</SectionTitle>
          {outcome === "deferred" && (
            <FormMessage tone="success" role="status">
              Progress saved. You can pick up where you left off.
            </FormMessage>
          )}
          {outcome === "complete" && (
            <FormMessage tone="success" role="status">
              Brand profile complete. New campaigns will use it.
            </FormMessage>
          )}
          {brand.is_complete ? (
            <p className="text-sm text-muted-foreground">
              Complete. Campaigns you create from now on start from this profile; earlier campaigns keep the brand details
              they were created with.
            </p>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                {brand.setup_state === "not_started"
                  ? "Tell us about your brand so campaigns sound and look like it."
                  : `${done} of ${total} required details saved.`}{" "}
                {brand.missing_fields.length > 0 && brand.setup_state !== "not_started" && (
                  <span className="font-medium text-foreground">Still needed: {brand.missing_fields.map(labelOf).join(", ")}.</span>
                )}
              </p>
              <Progress value={(done / total) * 100} className="h-1.5 max-w-md" aria-label="Brand setup progress" />
              {!brand.can_edit && <p className="text-sm text-muted-foreground">An Owner or Editor needs to finish the brand setup.</p>}
            </>
          )}
        </div>
        <div className="shrink-0">
          {brand.is_complete ? (
            <Button asChild variant="outline">
              <Link href="/brand">Review brand profile</Link>
            </Button>
          ) : (
            brand.can_edit && (
              <Button asChild>
                <Link href={`/onboarding?step=${resumeStep}`}>
                  {brand.setup_state === "not_started" ? "Start brand setup" : "Resume brand setup"}
                </Link>
              </Button>
            )
          )}
        </div>
      </CardContent>
    </Card>
  );
}
