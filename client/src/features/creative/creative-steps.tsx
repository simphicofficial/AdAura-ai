import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowIcon, BackIcon, CameraIcon, HangerIcon, TeamIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";

export type CreativeStep = "products" | "model" | "fitting";

const steps = [
  { id: "products", label: "Product", icon: CameraIcon },
  { id: "model", label: "Model", icon: TeamIcon },
  { id: "fitting", label: "Fitting", icon: HangerIcon },
] as const;

/** The parts of the Photos step. A product-only campaign has just its photos, so it needs no tabs (UI contract 06a). */
export function CreativeSteps({ campaignId, onModel, current }: { campaignId: string; onModel: boolean; current: CreativeStep }) {
  if (!onModel) return null;
  return (
    <nav aria-label="Photo steps" className="creative-tabs compact">
      {steps.map(({ id, label, icon: Icon }) => (
        <Link key={id} href={`/campaigns/${campaignId}/${id}`} aria-current={current === id ? "step" : undefined}>
          <Icon className="size-4" />
          {label}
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
