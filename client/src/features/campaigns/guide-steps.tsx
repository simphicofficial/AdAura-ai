import { StepThread } from "@/components/app/sunny";
import { SparkleIcon } from "@/components/icons";
import type { CampaignDetail } from "@/features/shared/api-types";

/** Guided mode (FR-031): every stage, what it needs, and where the campaign is now, as the stitched step thread. */
export function GuideSteps({ guide }: { guide: CampaignDetail["guide"] }) {
  return (
    <div className="mb-6 rounded-2xl bg-card p-5 md:p-6">
      <StepThread steps={guide.stages} />
      <p className="mt-5 flex items-start gap-2.5 rounded-xl bg-sun-soft px-3.5 py-2.5 text-sm font-medium text-foreground">
        <SparkleIcon className="mt-0.5 size-4 shrink-0" />
        {guide.next_action}
      </p>
    </div>
  );
}
