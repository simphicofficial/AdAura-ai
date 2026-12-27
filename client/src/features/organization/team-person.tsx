import { Mail } from "lucide-react";
import type { RoleName } from "@/features/identity/role-badge";
import { cn } from "@/lib/utils";
import type { components } from "@/server/api-schema";

export type Member = components["schemas"]["MembershipOut"];
export type Invitation = components["schemas"]["InvitationOut"];

/** One line of the team: someone who joined, or an invitation still waiting. */
export type Person =
  | { kind: "member"; id: string; name: string; email: string | null; role: RoleName; you: boolean; revision: number }
  | { kind: "invited"; id: string; name: string; email: string; role: RoleName; you: false; invitedOn: string };

/** Removed members and invitations that are no longer pending are not part of the team. */
export function teamOf(members: Member[], invitations: Invitation[], userId: string): Person[] {
  return [
    ...members
      .filter((m) => m.state === "active")
      .map((m): Person => ({
        kind: "member", id: m.membership_id, name: m.display_name ?? m.email ?? "Team member",
        email: m.email, role: m.role, you: m.user_id === userId, revision: m.revision,
      })),
    ...invitations
      .filter((i) => i.state === "pending")
      .map((i): Person => ({ kind: "invited", id: i.id, name: "Invited member", email: i.email, role: i.role, you: false, invitedOn: i.created_at })),
  ];
}

function initials(name: string) {
  return name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join("");
}

export function PersonIdentity({ person, large }: { person: Person; large?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-3 text-left">
      <span
        aria-hidden="true"
        className={cn(
          "grid shrink-0 place-items-center rounded-full text-sm font-semibold",
          large ? "size-13" : "size-11",
          person.kind === "invited" ? "bg-seashell text-rusty-spice" : "bg-onyx text-white",
        )}
      >
        {person.kind === "invited" ? <Mail className="size-4.5" /> : initials(person.name)}
      </span>
      <span className="grid min-w-0">
        <span className={cn("truncate font-semibold tracking-[-0.02em]", large ? "text-lg" : "text-[15px]")}>
          {person.name}
          {person.you && " (you)"}
        </span>
        {person.email && <span className="truncate text-xs text-muted-foreground">{person.email}</span>}
      </span>
    </span>
  );
}

export function PersonStatus({ person }: { person: Person }) {
  const pending = person.kind === "invited";
  return (
    <span className={cn("flex items-center gap-2 text-[13px]", pending && "text-rusty-spice")}>
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", pending ? "bg-crimson-carrot" : "bg-onyx")} />
      {pending ? "Pending" : "Joined"}
    </span>
  );
}
