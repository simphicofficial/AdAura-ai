"""Translate verified Clerk webhook events into idempotent projection calls.

Pure: no I/O. Each projection carries the provider time used for ordering. Objects use
``data.updated_at``; deleted objects have none, so the event's top-level ``timestamp`` is used.
A membership event also projects its user and organization from the embedded data, so it
converges even when it arrives before ``user.created`` or ``organization.created``.
"""

import logging
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from adaura.domain.identity.roles import MemberRole, UnmappedRole, map_clerk_role

logger = logging.getLogger("adaura.identity")

# Projection time for rows inserted only to anchor a removal: older than any real Clerk
# timestamp, so the next genuine event always overwrites them.
EPOCH = datetime(1970, 1, 1, tzinfo=UTC)


@dataclass(frozen=True)
class UserProjection:
    clerk_user_id: str
    email: str | None
    display_name: str | None
    updated_at: datetime
    deleted: bool


@dataclass(frozen=True)
class OrganizationProjection:
    clerk_org_id: str
    name: str
    updated_at: datetime
    deleted: bool


@dataclass(frozen=True)
class MembershipProjection:
    clerk_membership_id: str
    clerk_org_id: str
    clerk_user_id: str
    role: MemberRole | None
    updated_at: datetime
    deleted: bool


ProjectionCall = UserProjection | OrganizationProjection | MembershipProjection


def _at(milliseconds: int) -> datetime:
    return datetime.fromtimestamp(milliseconds / 1000, tz=UTC)


def _name(first: str | None, last: str | None) -> str | None:
    return " ".join(part for part in (first, last) if part) or None


def _primary_email(data: dict[str, Any]) -> str | None:
    primary = data.get("primary_email_address_id")
    for address in data.get("email_addresses") or []:
        if address.get("id") == primary:
            return str(address.get("email_address")) or None
    return None


def _user(data: dict[str, Any], deleted_at: datetime) -> UserProjection:
    if data.get("deleted"):
        return UserProjection(str(data["id"]), None, None, deleted_at, deleted=True)
    return UserProjection(
        str(data["id"]),
        _primary_email(data),
        _name(data.get("first_name"), data.get("last_name")),
        _at(int(data["updated_at"])),
        deleted=False,
    )


def _organization(data: dict[str, Any], deleted_at: datetime) -> OrganizationProjection:
    if data.get("deleted"):
        return OrganizationProjection(str(data["id"]), "", deleted_at, deleted=True)
    return OrganizationProjection(
        str(data["id"]), str(data["name"]), _at(int(data["updated_at"])), deleted=False
    )


def _membership(data: dict[str, Any], deleted: bool, event_at: datetime) -> list[ProjectionCall]:
    org = data["organization"]
    user = data["public_user_data"]
    ids = (str(data["id"]), str(org["id"]), str(user["user_id"]))
    identifier = user.get("identifier")
    email = identifier if identifier and "@" in identifier else None
    display_name = _name(user.get("first_name"), user.get("last_name"))
    if deleted:
        # Anchor the user and business (insert-if-missing) so the removal is always recorded,
        # even when it arrives before the membership's creation.
        return [
            UserProjection(ids[2], email, display_name, EPOCH, deleted=False),
            OrganizationProjection(ids[1], str(org.get("name") or ""), EPOCH, deleted=False),
            MembershipProjection(*ids, None, event_at, deleted=True),
        ]

    updated_at = _at(int(data["updated_at"]))
    try:
        role: MemberRole | None = map_clerk_role(data.get("role"))
    except UnmappedRole:
        # Fail closed: a role AdAura does not know grants nothing.
        logger.warning("role_unmapped clerk_org_id=%s role=%s", ids[1], data.get("role"))
        role = None
    return [
        UserProjection(
            ids[2],
            email,
            display_name,
            # A membership carries no user timestamp; its own time is a safe lower bound.
            updated_at,
            deleted=False,
        ),
        OrganizationProjection(ids[1], str(org["name"]), _at(int(org["updated_at"])), False),
        MembershipProjection(*ids, role, updated_at, deleted=role is None),
    ]


def to_projection(event: dict[str, Any]) -> list[ProjectionCall]:
    event_type = str(event.get("type", ""))
    data: dict[str, Any] = event.get("data") or {}
    event_at = _at(int(event["timestamp"]))
    match event_type:
        case "user.created" | "user.updated" | "user.deleted":
            return [_user(data, event_at)]
        case "organization.created" | "organization.updated" | "organization.deleted":
            return [_organization(data, event_at)]
        case "organizationMembership.created" | "organizationMembership.updated":
            return _membership(data, deleted=False, event_at=event_at)
        case "organizationMembership.deleted":
            return _membership(data, deleted=True, event_at=event_at)
        case _:
            return []
