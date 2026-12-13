import { FormMessage } from "@/components/app/page";
import { DsCard, DsCardBody, DsCardHead } from "@/components/ds/card";
import { TeamIcon } from "@/components/icons";
import { Save } from "lucide-react";
import { SubmitButton } from "@/components/app/submit-button";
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
    <DsCard role="region" aria-labelledby="team-title">
      <DsCardHead
        icon={TeamIcon}
        tone="brief"
        title="Team"
        titleId="team-title"
        sub={`${active.length} ${active.length === 1 ? "member" : "members"} in this business`}
      />
      <DsCardBody className="grid gap-3 pt-3 pb-5">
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
        <ul>
          {active.map((member) => {
            const name = member.display_name ?? member.email ?? "Team member";
            const fieldId = `role-${member.membership_id}`;
            return (
              <li key={member.membership_id} className="grid gap-2.5 border-t border-line-soft py-3 first:border-t-0 first:pt-1">
                {/* Design system list item: round avatar, two truncating lines, the role on the right. */}
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-sun text-xs font-extrabold text-foreground" aria-hidden="true">
                    {initials(name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13.5px] font-extrabold" title={name}>
                      {name}
                    </p>
                    {member.email && member.display_name && (
                      <p className="truncate text-xs text-muted-foreground" title={member.email}>
                        {member.email}
                      </p>
                    )}
                  </div>
                  {!canManage && <RoleBadge role={member.role} />}
                </div>
                {canManage && (
                  <form action={changeMemberRole} className="flex min-w-0 items-center gap-2">
                    <input type="hidden" name="membership_id" value={member.membership_id} />
                    <input type="hidden" name="expected_revision" value={member.revision} />
                    <label htmlFor={fieldId} className="sr-only">
                      Role for {name}
                    </label>
                    <NativeSelect id={fieldId} name="role" defaultValue={member.role} size="sm" className="min-w-0 flex-1">
                      <NativeSelectOption value="owner">Owner</NativeSelectOption>
                      <NativeSelectOption value="editor">Editor</NativeSelectOption>
                      <NativeSelectOption value="viewer">Viewer</NativeSelectOption>
                    </NativeSelect>
                    <SubmitButton variant="outline" size="sm" pendingText="Saving…">
                      <Save />
                      Save role
                    </SubmitButton>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      </DsCardBody>
    </DsCard>
  );
}
