// Test fixtures in the Clerk development instance, created through the Backend API.
// Users follow the +clerk_test convention, so no real inbox or password is involved.

const api = "https://api.clerk.com/v1";

type ClerkUser = { id: string };
type ClerkOrganization = { id: string; name: string };
type ClerkMembership = { id: string; role: string; organization: { id: string } };

export type IdentityFixtures = {
  owner: { id: string; email: string };
  other: { id: string; email: string };
  businessA: { id: string; name: string };
  businessB: { id: string; name: string };
};

export const fixtureNames = {
  ownerEmail: "e2e.owner+clerk_test@example.com",
  otherEmail: "e2e.other+clerk_test@example.com",
  businessA: "E2E Business A",
  businessB: "E2E Business B",
};

function secretKey(): string {
  const key = process.env.CLERK_SECRET_KEY;
  if (!key) throw new Error("CLERK_SECRET_KEY is required for the identity tests.");
  return key;
}

async function clerkApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${api}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secretKey()}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  if (!response.ok) {
    throw new Error(`Clerk ${init.method ?? "GET"} ${path} → ${response.status}: ${await response.text()}`);
  }
  return (await response.json()) as T;
}

export async function findUserByEmail(email: string): Promise<ClerkUser | undefined> {
  const users = await clerkApi<ClerkUser[]>(`/users?email_address=${encodeURIComponent(email)}`);
  return users[0];
}

async function ensureUser(email: string, firstName: string, lastName: string): Promise<ClerkUser> {
  return (
    (await findUserByEmail(email)) ??
    clerkApi<ClerkUser>("/users", {
      method: "POST",
      body: JSON.stringify({
        email_address: [email],
        first_name: firstName,
        last_name: lastName,
        skip_password_requirement: true,
      }),
    })
  );
}

async function ensureOrganization(name: string, creatorId: string): Promise<ClerkOrganization> {
  // The instance has organization slugs turned off, so fixtures are matched by name.
  const found = await clerkApi<{ data: ClerkOrganization[] }>(
    `/organizations?query=${encodeURIComponent(name)}&limit=10`,
  );
  return (
    found.data.find((organization) => organization.name === name) ??
    clerkApi<ClerkOrganization>("/organizations", {
      method: "POST",
      body: JSON.stringify({ name, created_by: creatorId }),
    })
  );
}

/** Puts the user in the organization with exactly this role. */
async function ensureMembership(organizationId: string, userId: string, role: string) {
  const memberships = await clerkApi<{ data: ClerkMembership[] }>(
    `/users/${userId}/organization_memberships?limit=100`,
  );
  const existing = memberships.data.find((membership) => membership.organization.id === organizationId);
  if (!existing) {
    await clerkApi(`/organizations/${organizationId}/memberships`, {
      method: "POST",
      body: JSON.stringify({ user_id: userId, role }),
    });
  } else if (existing.role !== role) {
    await clerkApi(`/organizations/${organizationId}/memberships/${userId}`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    });
  }
}

/** One user is Owner of business A and Viewer of business B, which another user owns. */
export async function ensureIdentityFixtures(): Promise<IdentityFixtures> {
  const owner = await ensureUser(fixtureNames.ownerEmail, "E2E", "Owner");
  const other = await ensureUser(fixtureNames.otherEmail, "E2E", "Other");
  const businessA = await ensureOrganization(fixtureNames.businessA, owner.id);
  const businessB = await ensureOrganization(fixtureNames.businessB, other.id);
  await ensureMembership(businessA.id, owner.id, "org:owner");
  await ensureMembership(businessB.id, other.id, "org:owner");
  await ensureMembership(businessB.id, owner.id, "org:viewer");
  return {
    owner: { id: owner.id, email: fixtureNames.ownerEmail },
    other: { id: other.id, email: fixtureNames.otherEmail },
    businessA: { id: businessA.id, name: businessA.name },
    businessB: { id: businessB.id, name: businessB.name },
  };
}

/** Somebody who has just signed up: no name, no business. */
export function createUser(email: string): Promise<ClerkUser> {
  return clerkApi<ClerkUser>("/users", { method: "POST", body: JSON.stringify({ email_address: [email], skip_password_requirement: true }) });
}

export async function invite(organizationId: string, email: string, inviterId: string) {
  await clerkApi(`/organizations/${organizationId}/invitations`, {
    method: "POST",
    body: JSON.stringify({ email_address: email, inviter_user_id: inviterId, role: "org:viewer" }),
  });
}

/** Deletes the businesses that a test's own user created, never the shared fixtures. */
export async function removeBusinessesOf(userId: string) {
  const { data } = await clerkApi<{ data: { organization: ClerkOrganization & { created_by?: string } }[] }>(`/users/${userId}/organization_memberships?limit=100`);
  for (const { organization } of data) {
    if (organization.created_by === userId) await clerkApi(`/organizations/${organization.id}`, { method: "DELETE" });
  }
}

export async function deleteUser(userId: string) {
  await clerkApi(`/users/${userId}`, { method: "DELETE" });
}
