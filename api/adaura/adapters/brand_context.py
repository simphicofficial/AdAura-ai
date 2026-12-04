"""Load the shared brand context for one business (FR-018). Worker role, read-only."""

from typing import Protocol
from uuid import UUID

from psycopg_pool import AsyncConnectionPool

from adaura.adapters.tenancy import business_transaction
from adaura.domain.brand.context import BrandContext, ReferenceText


class BrandContextReader(Protocol):
    async def load(self, business_id: UUID, version: int | None = None) -> BrandContext: ...


class PostgresBrandContextReader:
    def __init__(self, pool: AsyncConnectionPool) -> None:
        self._pool = pool

    async def load(self, business_id: UUID, version: int | None = None) -> BrandContext:
        """The given brand version (the current one by default) and the latest text of each
        current reference that was read successfully. Failed or pending references are left
        out, so planning proceeds without them (FR-023)."""
        async with business_transaction(self._pool, business_id) as conn:
            if version is None:
                cursor = await conn.execute(
                    "select current_version from adaura.brand_profiles where business_id = %s",
                    (business_id,),
                )
                row = await cursor.fetchone()
                version = int(row[0]) if row else 0
            fields: dict[str, object] = {}
            if version > 0:
                cursor = await conn.execute(
                    "select snapshot from adaura.brand_versions"
                    " where business_id = %s and version = %s",
                    (business_id, version),
                )
                row = await cursor.fetchone()
                if row is None:
                    raise LookupError(f"Brand version {version} does not exist.")
                fields = dict(row[0])
            cursor = await conn.execute(
                "select s.url, d.source_url, d.title, d.body_text, d.captured_at"
                " from adaura.reference_sites s"
                " join lateral (select source_url, title, body_text, captured_at"
                "   from adaura.reference_documents d"
                "   where d.business_id = s.business_id and d.reference_site_id = s.id"
                "   order by d.captured_at desc limit 1) d on true"
                " where s.business_id = %s and s.removed_at is null and s.status = 'ready'"
                " order by s.position",
                (business_id,),
            )
            references = [
                ReferenceText(url=r[0], source_url=r[1], title=r[2], text=r[3], captured_at=r[4])
                for r in await cursor.fetchall()
            ]
        return BrandContext(
            business_id=str(business_id), version=version, fields=fields, references=references
        )
