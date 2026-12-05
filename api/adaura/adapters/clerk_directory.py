"""Server-side Clerk lookups: membership reconciliation on first use and role changes.

Clerk owns organization membership. AdAura asks Clerk directly only when its local mirror
has not caught up (a late webhook) or when an Owner changes a role.
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Protocol

from clerk_backend_api import Clerk


class ClerkDirectoryError(Exception):
    """Clerk could not be reached or answered unexpectedly. The caller may retry."""


@dataclass(frozen=True)
class ClerkMembership:
    clerk_membership_id: str
    clerk_org_id: str
    org_name: str
    org_updated_at: datetime
    clerk_user_id: str
    email: str | None
    display_name: str | None
    user_updated_at: datetime
    role_key: str
    updated_at: datetime


@dataclass(frozen=True)
class ClerkInvitation:
    id: str
    email: str
    status: str


class ClerkDirectory(Protocol):
    async def get_membership(
        self, clerk_org_id: str, clerk_user_id: str
    ) -> ClerkMembership | None: ...

    async def update_membership_role(
        self, clerk_org_id: str, clerk_user_id: str, role_key: str
    ) -> ClerkMembership: ...

    async def delete_membership(self, clerk_org_id: str, clerk_user_id: str) -> None: ...

    async def create_invitation(
        self, clerk_org_id: str, inviter_clerk_user_id: str, email: str, role_key: str
    ) -> ClerkInvitation: ...

    async def revoke_invitation(
        self, clerk_org_id: str, invitation_id: str, requester_clerk_user_id: str
    ) -> None: ...


def from_millis(value: int) -> datetime:
    return datetime.fromtimestamp(value / 1000, tz=UTC)


def to_membership(raw: Any) -> ClerkMembership:
    """Convert a Clerk SDK ``OrganizationMembership`` into the fields AdAura projects."""
    user = raw.public_user_data
    organization = raw.organization
    names = [part for part in (user.first_name, user.last_name) if part]
    updated_at = from_millis(raw.updated_at)
    return ClerkMembership(
        clerk_membership_id=raw.id,
        clerk_org_id=organization.id,
        org_name=organization.name,
        org_updated_at=from_millis(organization.updated_at),
        clerk_user_id=user.user_id,
        email=user.identifier if user.identifier and "@" in user.identifier else None,
        display_name=" ".join(names) or None,
        # Membership responses carry no user timestamp. The membership time is a safe lower
        # bound: any later user.updated webhook still wins the projection's ordering check.
        user_updated_at=updated_at,
        role_key=raw.role,
        updated_at=updated_at,
    )


def is_not_found(error: Exception) -> bool:
    """Clerk answers 404 for an unknown or deleted organization or user."""
    return getattr(error, "status_code", None) == 404


class ClerkBackendDirectory:
    def __init__(self, secret_key: str, timeout_ms: int = 5000) -> None:
        self._secret_key = secret_key
        self._timeout_ms = timeout_ms

    async def get_membership(
        self, clerk_org_id: str, clerk_user_id: str
    ) -> ClerkMembership | None:
        try:
            async with Clerk(bearer_auth=self._secret_key) as clerk:
                page = await clerk.organization_memberships.list_async(
                    organization_id=clerk_org_id,
                    user_id=[clerk_user_id],
                    limit=1,
                    timeout_ms=self._timeout_ms,
                )
        except Exception as error:
            if is_not_found(error):
                return None
            raise ClerkDirectoryError(type(error).__name__) from error
        return to_membership(page.data[0]) if page.data else None

    async def update_membership_role(
        self, clerk_org_id: str, clerk_user_id: str, role_key: str
    ) -> ClerkMembership:
        try:
            async with Clerk(bearer_auth=self._secret_key) as clerk:
                updated = await clerk.organization_memberships.update_async(
                    organization_id=clerk_org_id,
                    user_id=clerk_user_id,
                    role=role_key,
                    timeout_ms=self._timeout_ms,
                )
        except Exception as error:
            raise ClerkDirectoryError(type(error).__name__) from error
        return to_membership(updated)

    async def delete_membership(self, clerk_org_id: str, clerk_user_id: str) -> None:
        """Remove the user from the organization. An already-removed member is not an error."""
        try:
            async with Clerk(bearer_auth=self._secret_key) as clerk:
                await clerk.organization_memberships.delete_async(
                    organization_id=clerk_org_id, user_id=clerk_user_id,
                    timeout_ms=self._timeout_ms,
                )
        except Exception as error:
            if is_not_found(error):
                return
            raise ClerkDirectoryError(type(error).__name__) from error

    async def create_invitation(
        self, clerk_org_id: str, inviter_clerk_user_id: str, email: str, role_key: str
    ) -> ClerkInvitation:
        try:
            async with Clerk(bearer_auth=self._secret_key) as clerk:
                created = await clerk.organization_invitations.create_async(
                    organization_id=clerk_org_id,
                    email_address=email,
                    role=role_key,
                    inviter_user_id=inviter_clerk_user_id,
                    expires_in_days=30,
                    timeout_ms=self._timeout_ms,
                )
        except Exception as error:
            raise ClerkDirectoryError(type(error).__name__) from error
        return ClerkInvitation(created.id, created.email_address, str(created.status))

    async def revoke_invitation(
        self, clerk_org_id: str, invitation_id: str, requester_clerk_user_id: str
    ) -> None:
        try:
            async with Clerk(bearer_auth=self._secret_key) as clerk:
                await clerk.organization_invitations.revoke_async(
                    organization_id=clerk_org_id,
                    invitation_id=invitation_id,
                    requesting_user_id=requester_clerk_user_id,
                    timeout_ms=self._timeout_ms,
                )
        except Exception as error:
            if is_not_found(error):
                return
            raise ClerkDirectoryError(type(error).__name__) from error
