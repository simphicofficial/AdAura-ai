"use client";

import { WandSparkles } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { SectionTitle } from "@/components/app/page";
import { ArrowIcon, TeamIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { ModelOut, QuoteOut } from "@/features/shared/api-types";
import { FollowJobs } from "@/features/shared/follow-jobs";
import { cn } from "@/lib/utils";
import { archiveModel, chooseModel, requestFitting } from "./model-actions";
import { CreativeSteps } from "./creative-steps";
import { CreateModel, UploadModel } from "./new-model";
import { credits, PriceNote } from "./price";
import { StepFailure, StepRail } from "./step-rail";
import { useCommand } from "./use-command";

export type Fit = "none" | "generating" | "review" | "accepted";

const poses: Record<string, string> = { standing_front: "Standing, front view", standing_three_quarter: "Standing, three-quarter view" };
const describe = (model: ModelOut) => (model.source === "uploaded" ? "Your photo" : (poses[model.description?.pose ?? ""] ?? "Created by AdAura"));

/** The fashion model step (FR-042, D35): the business's models, the one this campaign uses, and on to the fitting. */
export function ModelStep({
  campaignId,
  models,
  hidden,
  pictures,
  chosen,
  revision,
  mainPhoto,
  fit,
  hasAds,
  canEdit,
  consent,
  quotes,
}: {
  campaignId: string;
  models: ModelOut[];
  /** How many older models are left out, each with its own picture link to sign. */
  hidden: number;
  pictures: Record<string, string>;
  chosen: ModelOut | null;
  revision: number;
  mainPhoto: { id: string; src: string | undefined } | null;
  fit: Fit;
  /** Ads were made with the current model; another model sets them aside. */
  hasAds: boolean;
  canEdit: boolean;
  consent: { statement_version: string; text: string } | null;
  quotes: { model: QuoteOut | null; fitting: QuoteOut | null };
}) {
  const { run, running, error } = useCommand();
  const router = useRouter();
  const generating = models.filter((model) => model.status === "generating" && model.job_id).map((model) => model.job_id!);
  const next = `/campaigns/${campaignId}/fitting`;
  const loses = fit !== "none" || hasAds;
  const quote = quotes.fitting;

  const choose = (model: ModelOut) =>
    run(`choose-${model.id}`, { model: model.id, revision }, (key) => chooseModel(key, campaignId, model.id, revision));
  const fitNow = () =>
    quote && run("fit", { model: chosen?.id, photo: mainPhoto?.id, revision }, (key) => requestFitting(key, campaignId, quote.rate_version), () => router.push(next));

  return (
    <>
      <FollowJobs ids={generating} />
      <div className="grid items-start gap-[22px] min-[961px]:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
        <section aria-labelledby="library-title" className="campaign-panel grid gap-5">
          <CreativeSteps campaignId={campaignId} onModel current="model" />
          <div className="grid gap-3">
            <div>
              <SectionTitle id="library-title">Choose a model</SectionTitle>
              <p className="text-sm text-muted-foreground">Models belong to your business, so you can use them again.</p>
            </div>
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                <UploadModel campaignId={campaignId} consent={consent} />
                <CreateModel campaignId={campaignId} quote={quotes.model} />
              </div>
            )}
          </div>
          {error && error.name !== "fit" && <StepFailure error={error} />}
          {models.length === 0 ? (
            <div className="grid place-items-center gap-2 rounded-2xl border border-dashed border-accent-line bg-seashell/40 px-6 py-14 text-center">
              <TeamIcon className="size-8 text-rusty-spice" />
              <p className="font-semibold">No models yet</p>
              <p className="max-w-sm text-sm text-muted-foreground">
                {canEdit ? "Create one from a description, or upload a photo you have permission to use." : "An Owner or Editor can add one."}
              </p>
            </div>
          ) : (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(170px,100%),1fr))] gap-4">
              {models.map((model) => (
                <ModelCard
                  key={model.id}
                  model={model}
                  src={pictures[model.asset_id ?? ""]}
                  chosen={model.id === chosen?.id}
                  canEdit={canEdit}
                  warn={loses && model.id !== chosen?.id}
                  running={running}
                  onChoose={() => choose(model)}
                  onRemove={() => run(`remove-${model.id}`, { model: model.id, at: model.revision }, (key) => archiveModel(key, campaignId, model.id, model.revision))}
                />
              ))}
            </ul>
          )}
          {hidden > 0 && (
            <Link href="?models=all" className="text-sm font-medium text-rusty-spice underline-offset-4 hover:underline">
              Show {hidden} older {hidden === 1 ? "model" : "models"}
            </Link>
          )}
        </section>

        <StepRail
          title={!chosen ? "Choose who wears it" : fit === "accepted" ? `${chosen.display_name} wears your product` : `Dress ${chosen.display_name} in your product`}
          text={
            fit === "accepted"
              ? "The fitting is approved. You can go on to your ads."
              : fit === "review"
                ? "A fitting is ready for you to check."
                : fit === "generating"
                  ? "The fitting is being made. You can leave this page."
                  : "AdAura fits the garment to the model. You check the result before it is used."
          }
          error={error?.name === "fit" ? error : null}
          action={
            fit !== "none" || !canEdit ? (
              <Button asChild className="w-full">
                <Link href={fit === "accepted" ? `/campaigns/${campaignId}/products` : next}>
                  {fit === "accepted" ? "Continue to ads" : "See the fitting"}
                  <ArrowIcon />
                </Link>
              </Button>
            ) : (
              <Button className="w-full" onClick={fitNow} disabled={!chosen?.usable || !mainPhoto || !quote?.affordable} loading={running === "fit"} loadingText="Starting…">
                <WandSparkles />
                {quote ? `Create fitting for ${credits(quote.credits)}` : "Create fitting"}
              </Button>
            )
          }
          note={
            fit !== "none" || !canEdit ? undefined : !mainPhoto ? (
              <Link href={`/campaigns/${campaignId}/products`} className="font-medium underline underline-offset-2">
                Add a main product photo first
              </Link>
            ) : !chosen ? (
              "Choose a model to continue."
            ) : quote?.affordable ? (
              "Charged only if the fitting works."
            ) : (
              <PriceNote quote={quote} />
            )
          }
        >
          {(chosen || mainPhoto) && (
            <section aria-labelledby="inputs-title" className="campaign-panel">
              <h2 id="inputs-title" className="!text-[15px]">
                Going into the fitting
              </h2>
              <ul className="mt-3 grid gap-3 text-sm">
                {chosen && <Input src={pictures[chosen.asset_id ?? ""]} name={chosen.display_name} what="Model" />}
                {mainPhoto && <Input src={mainPhoto.src} name="Main photo" what="Main product photo" />}
              </ul>
            </section>
          )}
        </StepRail>
      </div>
    </>
  );
}

function Input({ src, name, what }: { src: string | undefined; name: string; what: string }) {
  return (
    <li className="flex items-center gap-3">
      <span className="relative h-[52px] w-[42px] shrink-0 overflow-hidden rounded-lg bg-bright-snow">{src && <Image src={src} alt="" fill unoptimized className="object-cover" />}</span>
      <span className="min-w-0">
        <span className="block truncate font-medium">{name}</span>
        <span className="block text-[13px] text-muted-foreground">{what}</span>
      </span>
    </li>
  );
}

function ModelCard({
  model,
  src,
  chosen,
  canEdit,
  warn,
  running,
  onChoose,
  onRemove,
}: {
  model: ModelOut;
  src: string | undefined;
  chosen: boolean;
  canEdit: boolean;
  /** Choosing this model sets the current fitting or ads aside, so ask first. */
  warn: boolean;
  running: string | null;
  onChoose: () => void;
  onRemove: () => void;
}) {
  const name = model.display_name;
  const usable = canEdit && model.usable && !chosen;
  const chooseButton = (
    <Button size="sm" variant="outline" onClick={warn ? undefined : onChoose} disabled={running !== null} loading={running === `choose-${model.id}`} loadingText="Choosing…" aria-label={`Choose ${name}`}>
      Choose
    </Button>
  );
  return (
    <li className="grid min-w-0 content-start gap-2.5">
      <div
        className={cn(
          "relative grid aspect-[4/5] place-items-center overflow-hidden rounded-2xl bg-bright-snow p-5 text-center text-sm text-muted-foreground",
          chosen && "shadow-[0_0_0_2px_var(--white),0_0_0_4px_var(--crimson-carrot)]",
        )}
      >
        {model.status === "ready" && src ? (
          <Image src={src} alt={`Model ${name}`} fill unoptimized className="object-cover" />
        ) : model.status === "generating" ? (
          <p className="grid justify-items-center gap-3">
            <WandSparkles className="size-6" />
            Being created. You can leave this page.
          </p>
        ) : model.status === "failed" ? (
          <p>{model.failure_message ?? "The picture could not be made."}</p>
        ) : (
          <p>The picture cannot be shown now.</p>
        )}
      </div>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold">{name}</p>
        <p className="text-[13px] text-muted-foreground">{describe(model)}</p>
      </div>
      <div className="flex min-h-8 flex-wrap items-center gap-2">
        {chosen ? (
          <span className="cm-badge cm-approval">Chosen</span>
        ) : model.status === "generating" ? (
          <span className="cm-badge cm-approval">In progress</span>
        ) : model.status === "failed" ? (
          <span className="cm-badge cm-problem">Not created</span>
        ) : null}
        {usable &&
          (warn ? (
            <ConfirmDialog
              trigger={chooseButton}
              title={`Use ${name} instead?`}
              description="The current fitting and any ads made with it are set aside, and an approval of those ads is withdrawn. You will need a new fitting."
              confirmLabel={`Use ${name}`}
              onConfirm={onChoose}
            />
          ) : (
            chooseButton
          ))}
        {canEdit && model.status !== "generating" && (
          <ConfirmDialog
            trigger={
              <Button size="sm" variant="ghost" disabled={running !== null} loading={running === `remove-${model.id}`} loadingText="Removing…" aria-label={`Remove ${name}`}>
                Remove
              </Button>
            }
            title={`Remove ${name}?`}
            description="This cannot be undone. Campaigns you are still working on lose the fittings made with this model. The picture is deleted after 30 days."
            confirmLabel="Remove model"
            destructive
            onConfirm={onRemove}
          />
        )}
      </div>
    </li>
  );
}
