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

/** The next thing to do for a campaign. `href` is null when that step has no screen. */
export function nextStep(campaign: { id: string; stage: string }): { label: string; href: string | null } {
  switch (campaign.stage) {
    case "brief":
      return { label: "Plan campaign", href: `/campaigns/${campaign.id}` };
    case "planning":
      return { label: "Drafting plan", href: `/campaigns/${campaign.id}` };
    case "plan_review":
      return { label: "Review plan", href: `/campaigns/${campaign.id}/plan` };
    case "creative_input":
      return { label: "Add product images", href: `/campaigns/${campaign.id}/products` };
    case "generating":
      return { label: "Open Creative studio", href: `/campaigns/${campaign.id}/studio` };
    case "content_review":
      return { label: "Review selected content", href: `/campaigns/${campaign.id}/review` };
    case "content_approved":
      return { label: "Set up publishing", href: `/campaigns/${campaign.id}/publish` };
    default:
      return { label: "Open campaign", href: `/campaigns/${campaign.id}` };
  }
}

export type DeskTab = "all" | "review" | "draft";

export const deskTabs: { id: DeskTab; label: string }[] = [
  { id: "all", label: "All campaigns" },
  { id: "review", label: "Needs review" },
  { id: "draft", label: "Drafts" },
];

export function deskHref(params: { tab?: string; q?: string; stage?: string; campaign?: string }): string {
  const search = new URLSearchParams();
  if (params.tab && params.tab !== "all") search.set("tab", params.tab);
  if (params.q) search.set("q", params.q);
  if (params.stage) search.set("stage", params.stage);
  if (params.campaign) search.set("campaign", params.campaign);
  const query = search.toString();
  return query ? `/desk?${query}` : "/desk";
}
