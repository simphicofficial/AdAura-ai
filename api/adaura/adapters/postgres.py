"""Connections to Postgres, and how their network trips are saved.

Every wait for the database costs one trip to it, and the database can be far away: about
34 ms from the live API, about 290 ms from a development computer. The code here and the
transactions in ``tenancy.py`` keep that number small, so a request costs a few trips and not
one for every statement.
"""

import asyncio
from collections.abc import Awaitable, Sequence
from contextlib import nullcontext
from typing import Any, LiteralString, overload

from psycopg import AsyncConnection, AsyncCursor
from psycopg_pool import AsyncConnectionPool


class _TurnTakingCursor(AsyncCursor[Any]):
    """While statements are being sent together, lets the other loaders send theirs before
    this one waits for its answer. Without it each loader would wait in turn."""

    async def fetchone(self) -> Any | None:
        await self._give_way()
        return await super().fetchone()

    async def fetchall(self) -> list[Any]:
        await self._give_way()
        return await super().fetchall()

    async def _give_way(self) -> None:
        if _sending_together(self.connection):
            await asyncio.sleep(0)


# How every connection works. Autocommit makes a single statement one trip instead of three;
# work that belongs together opens its own transaction.
CONNECTION_MODE: dict[str, Any] = {"autocommit": True, "cursor_factory": _TurnTakingCursor}


async def fetch_one(conn: AsyncConnection, query: LiteralString,
                    params: Sequence[object] = ()) -> tuple[Any, ...] | None:
    return await (await conn.execute(query, params)).fetchone()


async def fetch_all(conn: AsyncConnection, query: LiteralString,
                    params: Sequence[object] = ()) -> list[tuple[Any, ...]]:
    return await (await conn.execute(query, params)).fetchall()


def _sending_together(conn: AsyncConnection[Any]) -> bool:
    return bool(conn.info.pipeline_status)


@overload
async def together[A, B](conn: AsyncConnection, a: Awaitable[A], b: Awaitable[B],
                         /) -> tuple[A, B]: ...
@overload
async def together[A, B, C](conn: AsyncConnection, a: Awaitable[A], b: Awaitable[B],
                            c: Awaitable[C], /) -> tuple[A, B, C]: ...
@overload
async def together[A, B, C, D](conn: AsyncConnection, a: Awaitable[A], b: Awaitable[B],
                               c: Awaitable[C], d: Awaitable[D], /) -> tuple[A, B, C, D]: ...
@overload
async def together[A, B, C, D, E](
    conn: AsyncConnection, a: Awaitable[A], b: Awaitable[B], c: Awaitable[C], d: Awaitable[D],
    e: Awaitable[E], /) -> tuple[A, B, C, D, E]: ...


async def together(conn: AsyncConnection, /, *loaders: Awaitable[Any]) -> tuple[Any, ...]:
    """The results of loaders that do not need each other's answers, read in one trip.

    A loader sends one statement before it reads the answer. One that needs two at once uses
    ``together`` itself: its second statement would otherwise miss the trip.

    Statements reach the database in the order the loaders are given, so a loader that locks
    a row goes first and the ones after it see what the lock protects. When one fails, the
    rest end too, and the error is the one that happened first.
    """
    failures: list[BaseException] = []

    async def run(loader: Awaitable[Any]) -> Any:
        try:
            return await loader
        except BaseException as error:
            failures.append(error)
            raise

    loop = asyncio.get_running_loop()
    async with nullcontext() if _sending_together(conn) else conn.pipeline():
        # Eager tasks run at once until they wait, so a loader that itself reads things
        # together has sent all its statements before the first loader here waits.
        results = await asyncio.gather(
            *(asyncio.Task(run(loader), loop=loop, eager_start=True) for loader in loaders),
            return_exceptions=True)
        if failures:
            raise failures[0]
    return tuple(results)


def database_pool(url: str, max_size: int = 2) -> AsyncConnectionPool:
    """Open inside the event loop that owns this process and close at shutdown.

    A new TLS connection through the Supabase pooler can take about 2 s from a distant client,
    so waiting for a connection allows 10 s and each connect attempt 5 s. ``max_size`` comes
    from settings: every process's share of the connection budget is set there.
    """
    return AsyncConnectionPool(
        url,
        min_size=0,
        max_size=max_size,
        open=False,
        timeout=10,
        kwargs={
            **CONNECTION_MODE,
            "connect_timeout": 5,
            "options": "-c statement_timeout=3000",
        },
    )
