/** Labels and next actions for campaign statuses and workflow stages (FR-090, FR-092). */

const statusLabels: Record<string, string> = {
  draft: "Draft",
  review: "Awaiting approval",
  submitting: "Submitting",
  submitted: "Submitted",
  platform_review: "In platform review",
  scheduled: "Scheduled",
  active: "Active",
  paused: "Paused",
  completed: "Completed",
  rejected: "Rejected",
  failed: "Failed",
};

export function statusLabel(status: string): string {
  return statusLabels[status] ?? status.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

const DELIVERED = new Set(["submitting", "submitted", "platform_review", "scheduled", "active", "paused", "completed", "rejected", "failed"]);

/** The next thing to do for a campaign, in the prototype's words, and the screen it is on. */
export function nextStep(campaign: { id: string; stage: string; status?: string }): { label: string; href: string } {
  const at = (label: string, screen = "") => ({ label, href: `/campaigns/${campaign.id}${screen}` });
  if (DELIVERED.has(campaign.status ?? "")) return at("View calendar", "/publish");
  switch (campaign.stage) {
    case "brief":
    case "planning":
      return at("Edit brief");
    case "plan_review":
      return at("View plan", "/plan");
    case "creative_input":
    case "generating":
      return at("Open studio", "/products");
    case "content_review":
      return at("Review ad", "/review");
    case "content_approved":
      return at("Schedule", "/publish");
    default:
      return at("Continue");
  }
}

/** Where a campaign stands, as the campaign list groups and filters it. */
export const campaignStates = {
  live: "Live",
  scheduled: "Scheduled",
  approval: "Needs approval",
  draft: "Draft",
  paused: "Paused",
  ended: "Ended",
  problem: "Needs attention",
};

export type CampaignState = keyof typeof campaignStates;

const byStatus: Record<string, CampaignState> = {
  active: "live",
  submitting: "scheduled",
  submitted: "scheduled",
  platform_review: "scheduled",
  scheduled: "scheduled",
  review: "approval",
  paused: "paused",
  completed: "ended",
  rejected: "problem",
  failed: "problem",
};

export function campaignState({ status, stage }: { status: string; stage: string }): CampaignState {
  return byStatus[status] ?? (stage === "plan_review" || stage === "content_review" ? "approval" : "draft");
}
