"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { FormMessage } from "@/components/app/page";
import { TwinLoader } from "@/components/brand/twin-loader";
import { ArrowIcon, CheckIcon, HangerIcon, SparkleIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { FittingItemOut, FittingsOut, QuoteOut } from "@/features/shared/api-types";
import { FollowJobs } from "@/features/shared/follow-jobs";
import { decideFitting, requestFitting } from "./model-actions";
import { credits, PriceNote } from "./price";
import { StepRail } from "./step-rail";
import { useCommand } from "./use-command";

const checks = ["Colour and shape match", "Embroidery is in the right place", "It sits naturally on the body"];
const outcomes: Record<string, string> = { accepted: "Approved", rejected: "Rejected", superseded: "Set aside", failed: "Not made", generated: "Not decided", generating: "In progress" };

type Numbered = FittingItemOut & { version: number };

/** The fitting this screen is about: the one being made, else the newest for the chosen model and photo. */
function currentOf(fittings: Numbered[]): Numbered | undefined {
  return (
    fittings.find((fitting) => fitting.status === "generating") ??
    fittings.find((fitting) => fitting.matches_campaign && fitting.status === "generated") ??
    fittings.find((fitting) => fitting.matches_campaign && fitting.status === "accepted") ??
    fittings.find((fitting) => fitting.matches_campaign)
  );
}

/** Product fitting (FR-042): the garment on the model beside what went in, for a person to accept or reject. */
export function FittingStep({
  campaignId,
  data,
  pictures,
  quote,
  hasAds,
  canEdit,
}: {
  campaignId: string;
  data: FittingsOut;
  pictures: Record<string, string>;
  quote: QuoteOut | null;
  hasAds: boolean;
  canEdit: boolean;
}) {
  const { run, running, error } = useCommand();
  const router = useRouter();
  const fittings = data.fittings.map((fitting, index) => ({ ...fitting, version: data.fittings.length - index }));
  const current = currentOf(fittings);
  const accepted = fittings.find((fitting) => fitting.id === data.readiness.accepted_fitting_id);
  const earlier = fittings.filter((fitting) => fitting !== current && fitting.result_asset_id).slice(0, 4);
  const inputsMissing = !data.model?.usable || !data.primary_asset_id;
  const working = current?.status === "generating";
  const deciding = current?.status === "generated";
  const picture = current?.result_asset_id ? pictures[current.result_asset_id] : undefined;
  const ads = `/campaigns/${campaignId}/studio`;

  const make = () => quote && run("make", { after: fittings[0]?.id, revision: data.campaign_revision }, (key) => requestFitting(key, campaignId, quote.rate_version));
  const decide = (decision: "accepted" | "rejected") =>
    current &&
    run(decision, { fitting: current.id, revision: current.revision }, (key) => decideFitting(key, campaignId, current.id, decision, current.revision), () => {
      if (decision === "accepted") router.push(ads);
    });

  const makeButton = (label: string, variant: "default" | "outline") => (
    <Button className="w-full" variant={variant} onClick={make} disabled={inputsMissing || !quote?.affordable || running !== null} loading={running === "make"} loadingText="Starting…">
      <SparkleIcon />
      {quote ? `${label} for ${credits(quote.credits)}` : label}
    </Button>
  );
  const useButton = (
    <Button className="w-full" onClick={hasAds ? undefined : () => decide("accepted")} disabled={running !== null} loading={running === "accepted"} loadingText="Saving…">
      <CheckIcon strokeWidth={2.4} />
      Use this fitting
    </Button>
  );

  let title = "Create a fitting";
  let text: ReactNode = data.model && !inputsMissing ? `AdAura fits your main photo to ${data.model.display_name}. You check the result before it is used.` : "A fitting needs a model and a main product photo.";
  let action: ReactNode = canEdit ? makeButton("Create fitting", "default") : null;
  if (working) {
    title = "Making the fitting";
    text = "This usually takes about a minute. You can leave this page.";
    action = null;
  } else if (deciding) {
    title = "Does the product look right?";
    text = canEdit ? "Compare it with your product photo before you use it." : "An Owner or Editor decides.";
    action = canEdit && (
      <div className="grid gap-2">
        {hasAds ? (
          <ConfirmDialog
            trigger={useButton}
            title="Use this fitting instead?"
            description="The ads made with the earlier fitting are set aside, and an approval of them is withdrawn."
            confirmLabel="Use this fitting"
            onConfirm={() => decide("accepted")}
          />
        ) : (
          useButton
        )}
        <Button className="w-full" variant="outline" onClick={() => decide("rejected")} disabled={running !== null} loading={running === "rejected"} loadingText="Saving…">
          Not right, reject it
        </Button>
        {makeButton("Try again", "outline")}
      </div>
    );
  } else if (current && current === accepted) {
    title = "This fitting is approved";
    text = "Your ads are made from it.";
    action = (
      <div className="grid gap-2">
        <Button asChild className="w-full">
          <Link href={ads}>
            Continue to ads
            <ArrowIcon />
          </Link>
        </Button>
        {canEdit && makeButton("Make another", "outline")}
      </div>
    );
  } else if (current && canEdit) {
    title = current.status === "failed" ? "The fitting was not made" : "Try another fitting";
    text = current.status === "failed" ? "Nothing was charged. Try again, or use a clearer product photo." : "This one was rejected. A new fitting may turn out differently.";
    action = makeButton("Try again", "default");
  }
  const showsPrice = canEdit && !working;

  return (
    <>
      <FollowJobs ids={working ? [current.job_id] : []} />
      <div className="grid items-start gap-[22px] min-[1171px]:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
        <div className="fitting-comparison">
          <section aria-labelledby="fitting-title" className="grid min-w-0 gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="fitting-title" className="text-xl font-semibold tracking-[-0.04em]">
                {current && !working ? `Version ${current.version}` : "Fitting"}
              </h2>
              {current && (
                <Badge variant={current === accepted ? "success" : current.status === "failed" || current.status === "rejected" ? "danger" : "info"}>
                  {deciding ? "Waiting for your decision" : (outcomes[current.status] ?? current.status)}
                </Badge>
              )}
            </div>
            <div className="relative grid aspect-[4/5] place-items-center overflow-hidden rounded-[20px] bg-bright-snow p-6 text-center text-sm text-muted-foreground" aria-live="polite">
              {working ? (
                <TwinLoader label="Fitting your product on the model" />
              ) : picture ? (
                <Image src={picture} alt={`Fitting version ${current!.version}: your product on ${data.model?.display_name ?? "the model"}`} fill unoptimized className="object-cover" />
              ) : current?.failure_message ? (
                <FormMessage tone="error">{current.failure_message}</FormMessage>
              ) : current ? (
                <p>The picture cannot be shown now. Reload to try again.</p>
              ) : (
                <p className="grid justify-items-center gap-3">
                  <HangerIcon className="size-8 text-rusty-spice" />
                  {fittings.length > 0 ? "The model or main photo changed, so the earlier fitting no longer applies." : "The fitting shows here."}
                </p>
              )}
            </div>
          </section>
          <section aria-labelledby="compare-title" className="min-w-0">
            <h2 id="compare-title" className="mb-3 text-[15px] leading-7 font-semibold">
              Compare with
            </h2>
            <ul className="fitting-inputs grid gap-4">
              <Compare src={pictures[data.primary_asset_id ?? ""]} title="Your product photo" href={`/campaigns/${campaignId}/products`} link={canEdit ? "Change photo" : null} />
              <Compare src={pictures[data.model?.asset_id ?? ""]} title={data.model?.display_name ?? "No model chosen"} href={`/campaigns/${campaignId}/model`} link={canEdit ? (data.model ? "Change model" : "Choose a model") : null} />
              {earlier.map((fitting) => (
                <Compare key={fitting.id} src={pictures[fitting.result_asset_id!]} title={`Version ${fitting.version}`} text={outcomes[fitting.status]} />
              ))}
            </ul>
          </section>
        </div>
        <StepRail
          title={title}
          text={text}
          action={action}
          error={error}
          note={showsPrice && (quote?.affordable ? "You pay for a fitting only when it works." : <PriceNote quote={quote} />)}
        >
          <section aria-labelledby="checks-title" className="campaign-panel">
            <h2 id="checks-title" className="!text-[15px]">
              Check these three things
            </h2>
            <ul className="mt-3 grid gap-2.5 text-sm text-muted-foreground">
              {checks.map((check) => (
                <li key={check} className="flex items-center gap-2.5">
                  <CheckIcon className="size-4 shrink-0 text-rusty-spice" strokeWidth={2.2} />
                  {check}
                </li>
              ))}
            </ul>
          </section>
        </StepRail>
      </div>
    </>
  );
}

function Compare({ src, title, text, href, link }: { src: string | undefined; title: string; text?: string; href?: string; link?: string | null }) {
  return (
    <li className="min-w-0 text-sm">
      <span className="relative block aspect-[4/5] overflow-hidden rounded-xl bg-bright-snow">{src && <Image src={src} alt={title} fill unoptimized className="object-cover" />}</span>
      <span className="mt-2 block truncate font-medium">{title}</span>
      {text && <span className="block text-[13px] text-muted-foreground">{text}</span>}
      {href && link && (
        <Link href={href} className="inline-flex min-h-6 items-center text-[13px] font-medium text-rusty-spice underline-offset-4 hover:underline">
          {link}
        </Link>
      )}
    </li>
  );
}
