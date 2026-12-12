import Link from "next/link";
import { FormMessage } from "@/components/app/page";
import { ArrowIcon, CheckIcon, SparkleIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { components } from "@/server/api-schema";
import { brandSteps, labelOf } from "./fields";

type Brand = components["schemas"]["BrandResponse"];

const requiredCount = brandSteps.flatMap((step) => step.fields).filter((field) => field.name !== "accent_color").length;

/** A small header chip once the brand profile is complete: the accent swatch, a tick and a link to it. */
export function BrandChip({ brand }: { brand: Brand }) {
  const accent = brand.fields.accent_color;
  return (
    <Link
      href="/brand"
      aria-label="Brand profile complete. Review it"
      className="inline-flex h-12 items-center gap-2.5 rounded-xl border border-border bg-card pr-3.5 pl-2 text-sm font-bold shadow-card transition-colors hover:bg-sun-soft focus-visible:ring-3 focus-visible:ring-sun/60 focus-visible:outline-none"
    >
      <span className="size-8 rounded-lg border border-border" style={{ background: accent ?? "var(--sun)" }} aria-hidden="true" />
      <span className="max-w-40 truncate">{brand.fields.brand_name ?? "Brand profile"}</span>
      <span className="grid size-5 place-items-center rounded-full bg-success-soft text-success" aria-hidden="true">
        <CheckIcon className="size-3.5" strokeWidth={2.6} />
      </span>
    </Link>
  );
}

/** The desk's brand setup strip, shown only while the profile is incomplete (FR-016). */
export function SetupCard({ brand }: { brand: Brand }) {
  const resumeStep = brand.return_step ?? 1;
  const done = requiredCount - brand.missing_fields.length;
  const started = brand.setup_state !== "not_started";

  return (
    <section
      role="region"
      aria-labelledby="setup-title"
      className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-2xl border border-sun-deep/30 bg-sun-soft px-5 py-4 shadow-card"
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-sun" aria-hidden="true">
        <SparkleIcon className="size-5" />
      </span>
      <div className="grid min-w-[14rem] flex-1 gap-1.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="setup-title" className="text-base font-extrabold">
            {started ? "Finish your brand profile" : "Set up your brand profile"}
          </h2>
          <span className="text-sm font-bold tabular-nums text-muted-foreground">
            {done} of {requiredCount}
          </span>
        </div>
        <Progress value={(done / requiredCount) * 100} className="h-1.5 max-w-md bg-card" aria-label="Brand setup progress" />
        {started && brand.missing_fields.length > 0 && (
          <p className="text-xs text-muted-foreground">Still needed: {brand.missing_fields.map(labelOf).join(", ")}.</p>
        )}
        {!brand.can_edit && <p className="text-xs text-muted-foreground">An Owner or Editor needs to finish it.</p>}
      </div>
      {brand.can_edit && (
        <Button asChild>
          <Link href={`/onboarding?step=${resumeStep}`}>
            {started ? "Resume brand setup" : "Start brand setup"}
            <ArrowIcon />
          </Link>
        </Button>
      )}
    </section>
  );
}

/** The one-line result after leaving brand setup. */
export function SetupOutcome({ outcome }: { outcome?: string }) {
  if (outcome === "deferred") {
    return (
      <FormMessage tone="success" role="status">
        Progress saved. You can pick up where you left off.
      </FormMessage>
    );
  }
  if (outcome === "complete") {
    return (
      <FormMessage tone="success" role="status">
        Brand profile complete. New campaigns will use it.
      </FormMessage>
    );
  }
  return null;
}
