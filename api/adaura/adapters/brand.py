"""The business's brand profile through RLS: every query runs in the member's tenant context."""

from decimal import Decimal
from enum import Enum
from typing import Any, Protocol
from uuid import UUID

from psycopg import AsyncConnection
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.postgres import fetch_one, together
from adaura.adapters.tenancy import Member, tenant_read, tenant_transaction
from adaura.domain.brand.profile import (
    FIELD_NAMES,
    BrandFields,
    BrandState,
    CopyLanguage,
    SetupState,
    VisualTreatment,
)
from adaura.domain.brand.rules import BrandRefused, SavePlan


class BrandStore(Protocol):
    async def get(self, member: Member) -> BrandState: ...

    async def save(self, member: Member, plan: SavePlan, expected_revision: int) -> BrandState: ...


_CASTS = {"copy_language": "::adaura.brand_language"}
_READ = (
    "setup_state::text, return_step, "
    + ", ".join(f"{name}::text" if name in _CASTS else name for name in FIELD_NAMES)
    + ", revision, current_version, updated_at"
)
_RETURNING = "id, " + _READ


def _state(row: tuple[Any, ...]) -> BrandState:
    """Build a state from the columns of ``_READ`` (setup_state first)."""
    values = dict(zip(FIELD_NAMES, row[2 : 2 + len(FIELD_NAMES)], strict=True))
    language, treatment = values["copy_language"], values["visual_treatment"]
    values["copy_language"] = CopyLanguage(language) if language else None
    values["visual_treatment"] = VisualTreatment(treatment) if treatment else None
    tail = row[2 + len(FIELD_NAMES) :]
    return BrandState(
        fields=BrandFields(**values),
        setup_state=SetupState(row[0]),
        return_step=row[1],
        revision=int(tail[0]),
        version=int(tail[1]),
        updated_at=tail[2],
    )


def _param(value: Any) -> Any:
    return value.value if isinstance(value, Enum) else value


def _plain(value: Any) -> Any:
    """JSON-safe form of a field for the version snapshot."""
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, Decimal):
        return str(value)
    return value


async def load_brand(conn: AsyncConnection, business_id: UUID) -> BrandState:
    profile, business = await together(
        conn,
        fetch_one(conn, f"select {_READ} from adaura.brand_profiles where business_id = %s",  # noqa: S608 -- constant column list, values bound
                  (business_id,)),
        fetch_one(conn, "select name from adaura.businesses where id = %s", (business_id,)),
    )
    if profile is not None:
        return _state(profile)
    # Nothing saved yet: offer the business name as a starting point.
    return BrandState(
        fields=BrandFields(brand_name=business[0] if business else None),
        setup_state=SetupState.NOT_STARTED,
        return_step=None,
        revision=0,
        version=0,
    )


class PostgresBrandStore:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def get(self, member: Member) -> BrandState:
        async with tenant_read(self._pool, member) as conn:
            return await load_brand(conn, member.business_id)

    async def save(self, member: Member, plan: SavePlan, expected_revision: int) -> BrandState:
        values = [_param(getattr(plan.fields, name)) for name in FIELD_NAMES]
        bump = 1 if plan.content_changed else 0
        async with tenant_transaction(self._pool, member) as conn:
            if expected_revision == 0:
                columns = ", ".join(FIELD_NAMES)
                marks = ", ".join(f"%s{_CASTS.get(name, '')}" for name in FIELD_NAMES)
                cursor = await conn.execute(
                    "insert into adaura.brand_profiles"  # noqa: S608 -- constant column list, values bound
                    " (business_id, setup_state, return_step,"
                    f" {columns}, current_version, updated_by)"
                    f" values (%s, %s::adaura.brand_setup_state, %s, {marks}, %s, %s)"
                    f" on conflict (business_id) do nothing returning {_RETURNING}",
                    (
                        member.business_id,
                        plan.setup_state.value,
                        plan.return_step,
                        *values,
                        bump,
                        member.user_id,
                    ),
                )
            else:
                assignments = ", ".join(
                    f"{name} = %s{_CASTS.get(name, '')}" for name in FIELD_NAMES
                )
                # Compare-and-set: a concurrent save changed the revision, so zero rows match.
                cursor = await conn.execute(
                    "update adaura.brand_profiles set"  # noqa: S608 -- constant column list, values bound
                    " setup_state = %s::adaura.brand_setup_state, return_step = %s,"
                    f" {assignments}, current_version = current_version + %s, updated_by = %s"
                    " where business_id = %s and revision = %s"
                    f" returning {_RETURNING}",
                    (
                        plan.setup_state.value,
                        plan.return_step,
                        *values,
                        bump,
                        member.user_id,
                        member.business_id,
                        expected_revision,
                    ),
                )
            row = await cursor.fetchone()
            if row is None:
                raise BrandRefused("stale_revision")
            profile_id: UUID = row[0]
            state = _state(row[1:])

            if plan.content_changed:
                snapshot = {name: _plain(getattr(plan.fields, name)) for name in FIELD_NAMES}
                await conn.execute(
                    "insert into adaura.brand_versions"
                    " (business_id, brand_profile_id, version, snapshot, created_by)"
                    " values (%s, %s, %s, %s, %s)",
                    (
                        member.business_id,
                        profile_id,
                        state.version,
                        Jsonb(snapshot),
                        member.user_id,
                    ),
                )
            await conn.execute(
                "insert into adaura.audit_log"
                " (business_id, actor_user_id, actor_role, action, target_type, target_id, details)"
                " values (%s, %s, %s::adaura.member_role, 'brand.saved', 'brand_profile', %s, %s)",
                (
                    member.business_id,
                    member.user_id,
                    member.role.value,
                    str(profile_id),
                    Jsonb(
                        {
                            "setup_state": state.setup_state.value,
                            "version": state.version,
                            "revision": state.revision,
                        }
                    ),
                ),
            )
        return state
