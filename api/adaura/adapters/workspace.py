"""What every screen's frame shows about a business, in one read (FR-003, FR-126, FR-128)."""

from dataclasses import dataclass
from typing import Protocol

from psycopg_pool import AsyncConnectionPool

from adaura.adapters.entitlements import load_usage
from adaura.adapters.events import load_last_sequence
from adaura.adapters.notifications import count_unread
from adaura.adapters.postgres import together
from adaura.adapters.team import load_profile
from adaura.adapters.tenancy import Member, tenant_read
from adaura.domain.billing.entitlements import Usage


@dataclass(frozen=True)
class WorkspaceSummary:
    business_name: str
    usage: Usage
    unread_notifications: int
    last_event_id: int


class WorkspaceStore(Protocol):
    async def summary(self, member: Member) -> WorkspaceSummary: ...


class PostgresWorkspaceStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def summary(self, member: Member) -> WorkspaceSummary:
        async with tenant_read(self._pool, member) as conn:
            profile, usage, unread, last_event_id = await together(
                conn,
                load_profile(conn, member),
                load_usage(conn, member.business_id),
                count_unread(conn),
                load_last_sequence(conn, member.business_id),
            )
        return WorkspaceSummary(profile.business_name, usage, unread, last_event_id)
