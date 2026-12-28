"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { DecisionPanel, Eyebrow, FormMessage, SectionTitle } from "@/components/app/page";
import { IconTile } from "@/components/app/sunny";
import { CheckIcon, HangerIcon, SparkleIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { CostTag } from "@/features/preview/preview-notice";
import { earlierFittings, rates, sampleImages, type Fitting } from "@/features/preview/sample";
import { formatDay } from "@/features/shared/format";
import { StepFooter } from "./creative-steps";

type Status = "idle" | "generating" | "ready" | "accepted" | "rejected" | "failed";

const statusLabel: Record<Status, { text: string; variant: "muted" | "info" | "warning" | "success" | "danger" }> = {
  idle: { text: "Not generated", variant: "muted" },
  generating: { text: "Generating…", variant: "info" },
  ready: { text: "Ready for review", variant: "warning" },
  accepted: { text: "Accepted", variant: "success" },
  rejected: { text: "Rejected", variant: "danger" },
  failed: { text: "Failed", variant: "danger" },
};

const checks = ["Garment colour and silhouette", "Embroidery and fabric detail", "Placement and natural proportions"];

/** Product fitting (FR-040–042): the model and the product as separate inputs, one fitting to accept. */
export function FittingStep({ campaignId, canEdit, failed }: { campaignId: string; canEdit: boolean; failed?: boolean }) {
  const [status, setStatus] = useState<Status>(failed ? "failed" : "ready");
  const [history, setHistory] = useState<Fitting[]>(earlierFittings);
  const [version, setVersion] = useState(2);

  function generate() {
    if (status === "ready" || status === "rejected" || status === "accepted") {
      setHistory([{ id: `f-${version}`, version, src: sampleImages.studio, status: status === "accepted" ? "accepted" : "rejected", createdAt: new Date().toISOString() }, ...history]);
    }
    setStatus("generating");
    window.setTimeout(() => {
      setVersion((v) => v + 1);
      setStatus("ready");
    }, 2200);
  }

  const showImage = status === "ready" || status === "accepted" || status === "rejected";

  return (
    <>
      <div className="grid items-start gap-[22px] min-[1171px]:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
        <Card role="region" aria-labelledby="inputs-title">
          <CardHeader className="flex items-start gap-3">
            <IconTile icon={HangerIcon} tone="creative" />
            <div className="space-y-1">
              <SectionTitle id="inputs-title">Compare with your inputs</SectionTitle>
              <p className="text-sm text-muted-foreground">Both are needed. AdAura keeps them separate and never edits either one.</p>
            </div>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className="fitting-comparison">
          <div className="relative grid aspect-[4/5] place-items-center overflow-hidden rounded-2xl bg-card" aria-live="polite">
            {showImage ? (
              <Image src={sampleImages.editorial} alt={`Fitting version ${version}: the emerald suit on Areeba`} fill sizes="620px" className="object-cover" />
            ) : status === "generating" ? (
              <span className="grid justify-items-center gap-3 text-sm text-muted-foreground">
                <span className="size-10 animate-spin rounded-full border-4 border-input border-t-sun" aria-hidden="true" />
                Fitting the product on the model…
              </span>
            ) : (
              <span className="text-sm text-muted-foreground">No fitting yet.</span>
            )}
          </div>
            <div className="grid content-start gap-3">
              {[
                { label: "Selected model", name: "Areeba", detail: "Generated · standing, front view", src: sampleImages.model, href: `/campaigns/${campaignId}/model`, link: "Change model" },
                { label: "Fashion product", name: "emerald-flatlay.jpg", detail: "Main product image", src: sampleImages.flatlay, href: `/campaigns/${campaignId}/products`, link: "Change product images" },
              ].map((input) => (
                <figure key={input.label} className="overflow-hidden rounded-2xl bg-muted">
                  <div className="relative aspect-[4/5]">
                    <Image src={input.src} alt={`${input.label}: ${input.name}`} fill sizes="300px" className="object-cover" />
                  </div>
                  <figcaption className="grid gap-1 bg-card p-3.5">
                    <span className="text-xs font-bold text-muted-foreground uppercase">{input.label}</span>
                    <span className="font-bold">{input.name}</span>
                    <span className="text-xs text-muted-foreground">{input.detail}</span>
                    {canEdit && (
                      <Link href={input.href} className="text-sm font-bold underline underline-offset-2">
                        {input.link}
                      </Link>
                    )}
                  </figcaption>
                </figure>
              ))}
            </div>
            </div>
            {canEdit && (
              <div className="flex flex-wrap items-center gap-3">
                <Button onClick={generate} disabled={status === "generating"}>
                  <SparkleIcon />
                  {status === "idle" ? "Generate fitting" : "Generate a new fitting"}
                </Button>
                <CostTag credits={rates.fitting} />
                <span className="text-xs text-muted-foreground">Charged only when the fitting image is stored.</span>
              </div>
            )}
          </CardContent>
        </Card>

        <DecisionPanel light aria-labelledby="fitting-title" className="xl:sticky xl:top-6">
          <div className="flex items-center justify-between gap-3">
            <h2 id="fitting-title" className="text-xl font-extrabold">
              Fitting preview
            </h2>
            <Badge variant={statusLabel[status].variant}>
              {statusLabel[status].text}
              {showImage && ` · v${version}`}
            </Badge>
          </div>
          {status === "failed" && (
            <FormMessage tone="error" role="alert" className="text-foreground">
              The fitting could not be made: the product photo is cropped at the hem. Nothing was charged. Try another image or generate again.
            </FormMessage>
          )}
          {showImage && (
            <>
              <div>
                <Eyebrow className="text-muted-foreground">Check the fit before continuing</Eyebrow>
                <ul className="mt-2 grid gap-2 text-sm">
                  {checks.map((check) => (
                    <li key={check} className="flex items-center gap-2.5">
                      <CheckIcon className="size-4 text-sun" strokeWidth={2.4} />
                      {check}
                    </li>
                  ))}
                </ul>
              </div>
              {canEdit && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="default" onClick={() => setStatus("accepted")} disabled={status === "accepted"}>
                    <CheckIcon strokeWidth={2.4} />
                    {status === "accepted" ? "Fitting accepted" : "Accept this fitting"}
                  </Button>
                  <Button variant="secondary" className="bg-white text-foreground hover:bg-muted" onClick={() => setStatus("rejected")} disabled={status === "rejected"}>
                    Reject
                  </Button>
                </div>
              )}
            </>
          )}
          {history.length > 0 && (
            <div>
              <Eyebrow className="text-muted-foreground">Earlier fittings</Eyebrow>
              <ul className="mt-2 flex gap-2">
                {history.map((fit) => (
                  <li key={fit.id} className="grid w-16 gap-1 text-center text-[0.6875rem] text-muted-foreground">
                    <span className="relative block aspect-[4/5] overflow-hidden rounded-lg opacity-70">
                      <Image src={fit.src} alt={`Fitting version ${fit.version}, ${fit.status}`} fill sizes="64px" className="object-cover" />
                    </span>
                    v{fit.version} · {fit.status === "accepted" ? "accepted" : "rejected"}
                    <span className="sr-only">, {formatDay(fit.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </DecisionPanel>
      </div>
      <StepFooter
        back={{ href: `/campaigns/${campaignId}/model`, label: "Back to model" }}
        next={{
          href: `/campaigns/${campaignId}/studio`,
          label: "Use fitting and continue",
          disabled: status !== "accepted",
          hint: status === "accepted" ? undefined : "Accept a fitting to continue.",
        }}
      />
    </>
  );
}
