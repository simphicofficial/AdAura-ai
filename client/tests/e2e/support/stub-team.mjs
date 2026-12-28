// Members and invitations for the stub API, following the refusals the team screen depends on.
// The default is the signed-in Owner alone; POST /__stub/team-reset adds colleagues, a removed
// member, a pending invitation and a withdrawn one.

export function createTeam(user) {
  let members;
  let invitations;
  let failing = null;
  let next = 1;

  const member = (id, userId, email, name, role, state = "active") => ({
    membership_id: id, user_id: userId, email, display_name: name, role, state, revision: 1,
  });
  const invitation = (email, role, state = "pending") => ({
    id: `inv_${next++}`, email, role, state, created_at: "2026-12-20T09:00:00Z",
  });

  function reset(colleagues) {
    members = [member("mem_stub", user.id, user.email, user.display_name, "owner")];
    invitations = [];
    failing = null;
    if (!colleagues) return;
    members.push(
      member("mem_hina", "usr_hina", "hina@example.com", "Hina Malik", "editor"),
      member("mem_zain", "usr_zain", "zain@example.com", "Zain Ali", "viewer"),
      member("mem_sara", "usr_sara", "sara@example.com", "Sara Khan", "editor", "removed"),
    );
    invitations.push(invitation("new.hire@example.com", "editor"), invitation("withdrawn@example.com", "viewer", "revoked"));
  }
  reset(false);

  const refuse = (status, code, message) => ({ status, body: { code, message, request_id: "stub" } });
  const stale = () => refuse(409, "stale_revision", "This member changed since you loaded it. Refresh and try again.");
  const lastOwner = (target) =>
    target.role === "owner" && members.filter((m) => m.state === "active" && m.role === "owner").length <= 1
      ? refuse(409, "last_owner", "A business needs at least one Owner. Make someone else Owner first.")
      : null;

  /** Returns { status, body } for a team route, or null for any other path. */
  function route(method, path, query, body, role) {
    const [, resource, id] = path.match(/^\/v1\/(members|invitations)(?:\/([^/]+))?$/) ?? [];
    if (!resource) return null;
    if (method === "GET" && resource === failing) return refuse(503, "identity_unavailable", "Sign-in is not configured for this service.");
    if (resource === "members" && method === "GET") return { status: 200, body: { members } };
    if (role !== "owner") return refuse(403, "forbidden", "Only an Owner can manage the team.");

    if (resource === "members") {
      const target = members.find((m) => m.membership_id === id && m.state === "active");
      if (!target) return refuse(404, "not_found", "That member was not found in this business.");
      const expected = Number(method === "DELETE" ? query.get("expected_revision") : body.expected_revision);
      if (expected !== target.revision) return stale();
      const refusal = method === "DELETE" || body.role !== "owner" ? lastOwner(target) : null;
      if (refusal) return refusal;
      if (method === "DELETE") target.state = "removed";
      else target.role = body.role;
      target.revision += 1;
      return { status: 200, body: { membership: target } };
    }

    if (method === "GET") return { status: 200, body: { invitations } };
    if (method === "POST") {
      const email = String(body.email ?? "").trim().toLowerCase();
      if (members.some((m) => m.state === "active" && m.email === email)) return refuse(409, "already_member", "That person is already a member of this business.");
      if (invitations.some((i) => i.state === "pending" && i.email === email)) return refuse(409, "already_invited", "That person already has a pending invitation.");
      const created = invitation(email, body.role);
      invitations.push(created);
      return { status: 201, body: { invitation: created } };
    }
    const found = invitations.find((i) => i.id === id && i.state === "pending");
    if (!found) return refuse(404, "not_found", "That was not found in this business.");
    found.state = "revoked";
    return { status: 200, body: { invitation: found } };
  }

  /** Simulates another person's change, so the next save from an open screen is stale. */
  function touch(id) {
    const target = members.find((m) => m.membership_id === id);
    if (target) target.revision += 1;
  }

  /** Makes reading "members" or "invitations" fail until the next reset. */
  function fail(list) {
    failing = list;
  }

  return { reset, route, touch, fail };
}
