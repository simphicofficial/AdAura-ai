import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowIcon, BackIcon, CameraIcon, CheckIcon, HangerIcon, TeamIcon, VisualsIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type CreativeStep = "products" | "model" | "fitting" | "studio";

/** The Photos & ads sub-steps. A product-only campaign skips the model and fitting (UI contract 06a). */
export function creativeSteps(campaignId: string, onModel: boolean) {
  const all = [
    { id: "products" as const, label: "Product images", icon: CameraIcon, href: `/campaigns/${campaignId}/products` },
    { id: "model" as const, label: "Fashion model", icon: TeamIcon, href: `/campaigns/${campaignId}/model` },
    { id: "fitting" as const, label: "Product fitting", icon: HangerIcon, href: `/campaigns/${campaignId}/fitting` },
    { id: "studio" as const, label: "Creative studio", icon: VisualsIcon, href: `/campaigns/${campaignId}/studio` },
  ];
  return onModel ? all : all.filter((step) => step.id === "products" || step.id === "studio");
}

export function CreativeSteps({ campaignId, onModel, current }: { campaignId: string; onModel: boolean; current: CreativeStep }) {
  const steps = creativeSteps(campaignId, onModel);
  const index = steps.findIndex((step) => step.id === current);
  return (
    <nav aria-label="Photos and ads steps" className="mb-6">
      <ol className="flex flex-wrap gap-2">
        {steps.map((step, i) => {
          const state = i < index ? "done" : i === index ? "current" : "next";
          const Icon = step.icon;
          return (
            <li key={step.id}>
              <Link
                href={step.href}
                aria-current={state === "current" ? "step" : undefined}
                className={cn(
                  "flex h-10 items-center gap-2 rounded-full pr-4 pl-1.5 text-sm font-bold transition-colors",
                  state === "current" && "bg-foreground text-background",
                  state === "done" && "bg-card text-foreground hover:bg-white",
                  state === "next" && "bg-card/60 text-muted-foreground hover:text-foreground",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "grid size-7 place-items-center rounded-full",
                    state === "current" ? "bg-sun text-foreground" : state === "done" ? "bg-foreground text-background" : "bg-muted",
                  )}
                >
                  {state === "done" ? <CheckIcon className="size-3.5" strokeWidth={2.4} /> : <Icon className="size-3.5" />}
                </span>
                <span className="sr-only">{`Step ${i + 1}: `}</span>
                {step.label}
                {!onModel && step.id === "studio" && <span className="sr-only"> (model steps skipped: product only)</span>}
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * Back and continue for a step screen. `next.disabled` explains itself through `next.hint`.
 * With `next.onSave` the button saves first, and the screen opens `next.href` itself.
 */
export function StepFooter({
  back,
  next,
  children,
}: {
  back: { href: string; label: string };
  next: { href: string; label: string; disabled?: boolean; hint?: ReactNode; onSave?: () => void; saving?: boolean };
  children?: ReactNode;
}) {
  return (
    <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-card px-5 py-4">
      <Button asChild variant="outline">
        <Link href={back.href}>
          <BackIcon />
          {back.label}
        </Link>
      </Button>
      <div className="flex flex-wrap items-center justify-end gap-3">
        {next.hint && <p className="text-sm text-muted-foreground">{next.hint}</p>}
        {children}
        {next.disabled || next.onSave ? (
          <Button type="button" onClick={next.onSave} disabled={next.disabled} loading={next.saving} loadingText="Saving…">
            {next.label}
            <ArrowIcon />
          </Button>
        ) : (
          <Button asChild>
            <Link href={next.href}>
              {next.label}
              <ArrowIcon />
            </Link>
          </Button>
        )}
      </div>
    </div>
  );
}
