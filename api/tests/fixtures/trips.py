"""Counts the network trips a database connection makes.

A trip is one wait for the server: the client sends, then the server answers. Trips are what a
request pays for when the database is far away, and unlike a time they do not depend on how
busy the network is. A small local relay sits between the test and the database and counts
each change of direction. It passes bytes on unread, so TLS stays end to end.
"""

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from urllib.parse import urlsplit, urlunsplit


class Trips:
    def __init__(self) -> None:
        self._count = 0
        self._lines: set[asyncio.StreamWriter] = set()

    def add(self) -> None:
        self._count += 1

    def take(self) -> int:
        """Trips since the last call."""
        count, self._count = self._count, 0
        return count

    def opened(self, line: asyncio.StreamWriter) -> None:
        self._lines.add(line)

    def cut(self) -> None:
        """Every connection ends without a word, as when a network device drops it."""
        for line in self._lines:
            line.transport.abort()
        self._lines.clear()


async def _relay(client: tuple[asyncio.StreamReader, asyncio.StreamWriter],
                 server: tuple[asyncio.StreamReader, asyncio.StreamWriter],
                 trips: Trips) -> None:
    asking = False

    async def copy(source: asyncio.StreamReader, target: asyncio.StreamWriter,
                   from_client: bool) -> None:
        nonlocal asking
        try:
            while data := await source.read(65536):
                if from_client and not asking:
                    trips.add()
                asking = from_client
                target.write(data)
                await target.drain()
        except ConnectionError:
            pass
        finally:
            target.close()

    await asyncio.gather(copy(client[0], server[1], True), copy(server[0], client[1], False))


@asynccontextmanager
async def counted(url: str) -> AsyncIterator[tuple[str, Trips]]:
    """``url`` through the counting relay, and its counter."""
    parts = urlsplit(url)
    trips = Trips()

    async def accept(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        upstream = await asyncio.open_connection(parts.hostname, parts.port or 5432)
        trips.opened(writer)
        await _relay((reader, writer), upstream, trips)

    server = await asyncio.start_server(accept, "127.0.0.1", 0)
    try:
        port = server.sockets[0].getsockname()[1]
        login = parts.netloc.rpartition("@")[0]
        yield urlunsplit(parts._replace(netloc=f"{login}@127.0.0.1:{port}")), trips
    finally:
        server.close()
