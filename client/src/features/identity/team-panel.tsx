import { FormMessage, SectionTitle } from "@/components/app/page";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Save } from "lucide-react";
import { SubmitButton } from "@/components/app/submit-button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { changeMemberRole } from "./actions";
import { RoleBadge, type RoleName } from "./role-badge";

export type TeamMember = {
  membership_id: string;
  email: string | null;
  display_name: string | null;
  role: RoleName;
  state: "active" | "removed";
  revision: number;
};

const teamErrors: Record<string, string> = {
  forbidden: "Only an Owner can change member roles.",
  not_found: "That member is no longer in this business.",
  stale_revision: "This member changed since the page loaded. Review the list and try again.",
  last_owner: "A business needs at least one Owner. Make someone else Owner first.",
  provider_unavailable: "The role could not be changed right now. Try again.",
  api_unavailable: "The campaign API is unavailable. Try again.",
};

function initials(name: string) {
  return name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("");
}

export function TeamPanel({
  members,
  canManage,
  error,
  saved,
}: {
  members: TeamMember[];
  canManage: boolean;
  error?: string;
  saved: boolean;
}) {
  const active = members.filter((member) => member.state === "active");
  return (
    <Card role="region" aria-labelledby="team-title" className="min-w-0">
      <CardHeader>
        <SectionTitle id="team-title">Team</SectionTitle>
        <p className="text-sm text-muted-foreground">
          {active.length} {active.length === 1 ? "member" : "members"} in this business
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && (
          <FormMessage tone="error" role="alert">
            {teamErrors[error] ?? "The role could not be changed."}
          </FormMessage>
        )}
        {saved && !error && (
          <FormMessage tone="success" role="status">
            Role updated.
          </FormMessage>
        )}
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
          {active.map((member) => {
            const name = member.display_name ?? member.email ?? "Team member";
            const fieldId = `role-${member.membership_id}`;
            return (
              <li key={member.membership_id} className="flex flex-wrap items-center justify-between gap-3 bg-card px-4 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar className="size-9">
                    <AvatarFallback className="bg-sun text-xs font-extrabold text-foreground">{initials(name)}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{name}</p>
                    {member.email && member.display_name && <p className="truncate text-xs text-muted-foreground">{member.email}</p>}
                  </div>
                </div>
                {canManage ? (
                  <form action={changeMemberRole} className="flex items-center gap-2">
                    <input type="hidden" name="membership_id" value={member.membership_id} />
                    <input type="hidden" name="expected_revision" value={member.revision} />
                    <label htmlFor={fieldId} className="sr-only">
                      Role for {name}
                    </label>
                    <NativeSelect id={fieldId} name="role" defaultValue={member.role} size="sm" className="w-32">
                      <NativeSelectOption value="owner">Owner</NativeSelectOption>
                      <NativeSelectOption value="editor">Editor</NativeSelectOption>
                      <NativeSelectOption value="viewer">Viewer</NativeSelectOption>
                    </NativeSelect>
                    <SubmitButton variant="outline" size="sm" pendingText="Saving…">
                      <Save />
                      Save role
                    </SubmitButton>
                  </form>
                ) : (
                  <RoleBadge role={member.role} />
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
