import Link from "next/link";
import { HangerIllustration } from "@/components/app/sunny";
import { Button } from "@/components/ui/button";

/** A deep link to the model or fitting step of a product-only campaign: say why it is skipped and where to go. */
export function SkippedStep({ campaignId, step }: { campaignId: string; step: string }) {
  return (
    <section aria-labelledby="skipped-title" className="grid place-items-center gap-4 rounded-[1.75rem] bg-card px-6 py-14 text-center">
      <HangerIllustration className="size-16" />
      <h2 id="skipped-title" className="text-xl font-extrabold">
        No {step} for this campaign
      </h2>
      <p className="max-w-md text-sm text-muted-foreground">
        The brief shows the product on its own, so AdAura builds the visuals straight from your main image. To use a model, change
        &ldquo;How should the product appear?&rdquo; in the brief.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button asChild variant="outline">
          <Link href={`/campaigns/${campaignId}`}>Open the brief</Link>
        </Button>
        <Button asChild>
          <Link href={`/campaigns/${campaignId}/studio`}>Go to Creative studio</Link>
        </Button>
      </div>
    </section>
  );
}
