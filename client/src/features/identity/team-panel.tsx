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
    <section className="card" aria-labelledby="team-title">
      <h2 id="team-title">Team</h2>
      {error && (
        <p className="form-message error" role="alert">
          {teamErrors[error] ?? "The role could not be changed."}
        </p>
      )}
      {saved && !error && (
        <p className="form-message success" role="status">
          Role updated.
        </p>
      )}
      <ul className="team-list">
        {active.map((member) => {
          const name = member.display_name ?? member.email ?? "Team member";
          const fieldId = `role-${member.membership_id}`;
          return (
            <li key={member.membership_id} className="team-row">
              <div>
                <p className="team-name">{name}</p>
                {member.email && member.display_name && <p className="team-email">{member.email}</p>}
              </div>
              {canManage ? (
                <form action={changeMemberRole} className="role-form">
                  <input type="hidden" name="membership_id" value={member.membership_id} />
                  <input type="hidden" name="expected_revision" value={member.revision} />
                  <label htmlFor={fieldId} className="visually-hidden">
                    Role for {name}
                  </label>
                  <select id={fieldId} name="role" defaultValue={member.role}>
                    <option value="owner">Owner</option>
                    <option value="editor">Editor</option>
                    <option value="viewer">Viewer</option>
                  </select>
                  <button type="submit" className="secondary">
                    Save role
                  </button>
                </form>
              ) : (
                <RoleBadge role={member.role} />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
