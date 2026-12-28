import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowIcon, BackIcon, CameraIcon, HangerIcon, TeamIcon, VisualsIcon } from "@/components/icons";

import { Button } from "@/components/ui/button";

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
  const overview = current === "products" || current === "studio";
  const visible = overview ? steps.filter(step => step.id === "products" || step.id === "studio")
    : steps.filter(step => step.id !== "studio");
  return (
    <nav aria-label="Photos and ads steps" className={overview ? "creative-tabs" : "creative-tabs compact"}>
      {visible.map(({ id, href, icon: Icon }) => (
        <Link key={id} href={href} aria-current={current === id ? "step" : undefined}>
          {overview ? (id === "products" ? "01  Image" : "02  Content") : (
            <><Icon className="size-4" />{{products:"Product",model:"Model",fitting:"Fitting",studio:"Studio"}[id]}</>
          )}
        </Link>
      ))}
    </nav>
  );
}

/** Back and continue for a step screen. `next.disabled` explains itself through `next.hint`. */
export function StepFooter({
  back,
  next,
  children,
}: {
  back: { href: string; label: string };
  next: { href: string; label: string; disabled?: boolean; hint?: ReactNode };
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
        {next.disabled ? (
          <Button disabled>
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
