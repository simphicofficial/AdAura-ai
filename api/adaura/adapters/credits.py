"""Credits and slots through the definer functions in ``credits_and_quota`` (FR-128 to FR-138).

Runtime roles cannot write the ledger, reservations or usage directly: every change goes
through ``reserve_credits``, ``settle_credits``, ``allocate_slot`` and ``release_slot``, which
take the business's usage lock. Their SQLSTATEs map to domain errors here.
"""

import contextlib
from collections.abc import Iterator
from dataclasses import dataclass
from uuid import UUID

from psycopg import AsyncConnection
from psycopg import errors as pg_errors
from psycopg_pool import AsyncConnectionPool

from adaura.domain.billing.credits import (
    BillingError,
    InsufficientCredits,
    NoCapacity,
    ReadOnly,
    UnpricedOperation,
)
from adaura.domain.billing.entitlements import SlotKind

SQLSTATES: dict[str, type[BillingError]] = {
    "AD001": InsufficientCredits,
    "AD002": UnpricedOperation,
    "AD003": ReadOnly,
    "AD004": NoCapacity,
}


@contextlib.contextmanager
def billing_errors() -> Iterator[None]:
    """Turn the billing SQLSTATEs into domain errors; anything else propagates unchanged."""
    try:
        yield
    except pg_errors.Error as error:
        kind = SQLSTATES.get(error.sqlstate or "")
        if kind is None:
            raise
        raise kind(error.sqlstate) from error


@dataclass(frozen=True)
class Reservation:
    id: UUID
    operation_key: str
    quoted_credits: int
    monthly_held: int
    top_up_held: int
    status: str


_COLUMNS = "id, operation_key, quoted_credits, monthly_held, top_up_held, status::text"


async def reserve_credits(
    conn: AsyncConnection,
    operation_key: str,
    operation: str,
    job_id: UUID | None = None,
    actor: UUID | None = None,
) -> Reservation | None:
    """Hold credits for one operation, or return the existing hold for this key. ``None`` means
    the operation is free. Raises ``InsufficientCredits``, ``UnpricedOperation`` or ``ReadOnly``.
    """
    with billing_errors():
        cursor = await conn.execute(
            f"select {_COLUMNS} from adaura.reserve_credits(%s, %s, %s, %s)"  # noqa: S608 -- constant column list
            " where id is not null",
            (operation_key, operation, job_id, actor),
        )
        row = await cursor.fetchone()
    return Reservation(*row) if row else None


async def find_hold(conn: AsyncConnection, operation_key: str) -> Reservation | None:
    """The hold made under a key, read without making one. A worker uses this for a hold the
    API was meant to make: a missing hold then stays missing."""
    cursor = await conn.execute(
        f"select {_COLUMNS} from adaura.credit_reservations where operation_key = %s",  # noqa: S608 -- constant column list
        (operation_key,),
    )
    row = await cursor.fetchone()
    return Reservation(*row) if row else None


async def held_for_job(conn: AsyncConnection, job_id: UUID) -> list[Reservation]:
    """Every hold of a job that is still held."""
    cursor = await conn.execute(
        f"select {_COLUMNS} from adaura.credit_reservations"  # noqa: S608 -- constant column list
        " where job_id = %s and status = 'held' order by operation_key",
        (job_id,),
    )
    return [Reservation(*row) for row in await cursor.fetchall()]


async def settle_credits(conn: AsyncConnection, reservation_id: UUID, charge: int) -> Reservation:
    with billing_errors():
        cursor = await conn.execute(
            f"select {_COLUMNS} from adaura.settle_credits(%s, %s)",  # noqa: S608 -- constant
            (reservation_id, charge),
        )
        row = await cursor.fetchone()
    assert row is not None
    return Reservation(*row)


async def allocate_slot(conn: AsyncConnection, kind: SlotKind) -> int:
    """Take one slot; returns the new count in use. Raises ``NoCapacity`` or ``ReadOnly``."""
    with billing_errors():
        cursor = await conn.execute("select adaura.allocate_slot(%s)", (kind.value,))
        row = await cursor.fetchone()
    return int(row[0]) if row else 0


async def release_slot(conn: AsyncConnection, kind: SlotKind) -> int:
    with billing_errors():
        cursor = await conn.execute("select adaura.release_slot(%s)", (kind.value,))
        row = await cursor.fetchone()
    return int(row[0]) if row else 0


async def orphaned_reservations(pool: AsyncConnectionPool, limit: int) -> list[tuple[UUID, UUID]]:
    """Holds still held although their job failed more than five minutes ago, as (business,
    reservation) pairs. IDs only, from a worker definer function."""
    async with pool.connection() as conn, conn.transaction():
        cursor = await conn.execute(
            "select business_id, reservation_id from adaura.orphaned_reservations(%s)", (limit,))
        return [(row[0], row[1]) for row in await cursor.fetchall()]
