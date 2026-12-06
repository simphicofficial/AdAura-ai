import type { CampaignDetail } from "@/features/shared/api-types";

/** Guided mode (FR-031): every stage, what it needs, and where the campaign is now. */
export function GuideSteps({ guide }: { guide: CampaignDetail["guide"] }) {
  return (
    <div className="guide">
      <ol className="guide-steps" aria-label="Campaign steps">
        {guide.stages.map((stage, index) => (
          <li key={stage.key} className={`guide-step ${stage.state}`} aria-current={stage.state === "current" ? "step" : undefined}>
            <span className="guide-mark" aria-hidden="true">
              {stage.state === "done" ? "✓" : index + 1}
            </span>
            <span className="guide-title">{stage.title}</span>
            <span className="visually-hidden">
              {stage.state === "done" ? " (done)" : stage.state === "current" ? " (current step)" : " (upcoming)"}. {stage.explanation}
            </span>
          </li>
        ))}
      </ol>
      <p className="guide-next">{guide.next_action}</p>
    </div>
  );
}
