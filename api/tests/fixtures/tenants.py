"""Two seeded test businesses on the Supabase Cloud test project.

Business A: U1 Owner, U2 Editor, U3 Viewer. Business B: U1 Viewer, U4 Owner.
Rows are projected through the same SECURITY DEFINER functions the webhook uses and are left
as removed tombstones afterwards, because runtime roles cannot delete identity records.
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import uuid4

import psycopg

from adaura.adapters.clerk_directory import ClerkMembership
from adaura.adapters.tenancy import project_membership

SEATS = {
    "a": {"u1": "org:owner", "u2": "org:editor", "u3": "org:viewer"},
    "b": {"u1": "org:viewer", "u4": "org:owner"},
}


@dataclass(frozen=True)
class Tenants:
    suffix: str
    memberships: dict[tuple[str, str], ClerkMembership]

    def org(self, business: str) -> str:
        return f"org_acc_{business}_{self.suffix}"

    def user(self, person: str) -> str:
        return f"user_acc_{person}_{self.suffix}"

    def find(self, clerk_org_id: str, clerk_user_id: str) -> ClerkMembership | None:
        for membership in self.memberships.values():
            if (membership.clerk_org_id, membership.clerk_user_id) == (
                clerk_org_id,
                clerk_user_id,
            ):
                return membership
        return None


def build_tenants(address: str = "{name}@example.test") -> Tenants:
    """``address`` gives every person an email address; the default one can never be written to."""
    suffix = uuid4().hex[:12]
    now = datetime.now(UTC)
    memberships: dict[tuple[str, str], ClerkMembership] = {}
    for business, seats in SEATS.items():
        for person, role_key in seats.items():
            memberships[(business, person)] = ClerkMembership(
                clerk_membership_id=f"orgmem_acc_{business}_{person}_{suffix}",
                clerk_org_id=f"org_acc_{business}_{suffix}",
                org_name=f"Acceptance business {business.upper()}",
                org_updated_at=now,
                clerk_user_id=f"user_acc_{person}_{suffix}",
                email=address.format(name=f"{person}.{suffix}"),
                display_name=person.upper(),
                user_updated_at=now,
                role_key=role_key,
                updated_at=now,
            )
    return Tenants(suffix, memberships)


async def seed(url: str, tenants: Tenants) -> None:
    async with (await psycopg.AsyncConnection.connect(url) as conn, conn.transaction(),
                conn.pipeline()):
        for membership in tenants.memberships.values():
            await project_membership(conn, membership)


async def tombstone(url: str, tenants: Tenants) -> None:
    removed = datetime.now(UTC)
    async with (await psycopg.AsyncConnection.connect(url) as conn, conn.transaction(),
                conn.pipeline()):
        for business in SEATS:
            await conn.execute(
                "select adaura.project_clerk_organization(%s, %s, %s, true)",
                (tenants.org(business), f"Acceptance business {business.upper()}", removed),
            )
