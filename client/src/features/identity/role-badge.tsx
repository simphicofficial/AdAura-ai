import { Badge } from "@/components/ui/badge";

export type RoleName = "owner" | "editor" | "viewer";

const labels: Record<RoleName, string> = { owner: "Owner", editor: "Editor", viewer: "Viewer" };
const variants = { owner: "default", editor: "info", viewer: "muted" } as const;

/** Role is always shown as text; color only reinforces it. */
export function RoleBadge({ role }: { role: RoleName }) {
  return (
    <Badge variant={variants[role]} className={`role-badge role-${role}`}>
      {labels[role]}
    </Badge>
  );
}

export const capabilityLabels: Record<string, string> = {
  view_workspace: "View the business workspace",
  edit_brand_and_drafts: "Edit the brand profile and campaign drafts",
  approve_plan_and_content: "Approve campaign plans and content",
  prepare_spend_proposal: "Prepare budget and spend proposals",
  authorize_spend: "Authorize publishing and ad spend",
  manage_team_accounts_billing: "Manage the team, connected accounts and billing",
  view_connection_availability: "See which ad accounts are connected",
};
