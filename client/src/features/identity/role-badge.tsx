import { Badge } from "@/components/ui/badge";

export type RoleName = "owner" | "editor" | "viewer";

export const roleLabel: Record<RoleName, string> = { owner: "Owner", editor: "Editor", viewer: "Viewer" };
const variants = { owner: "default", editor: "info", viewer: "muted" } as const;

/** Role is always shown as text; color only reinforces it. */
export function RoleBadge({ role }: { role: RoleName }) {
  return (
    <Badge variant={variants[role]} className={`role-badge role-${role}`}>
      {roleLabel[role]}
    </Badge>
  );
}
