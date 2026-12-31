"""The connection pool the cloud tests use."""

from psycopg_pool import AsyncConnectionPool

from adaura.adapters.postgres import CONNECTION_MODE


def cloud_pool(url: str, max_size: int = 4, timeout: float = 30) -> AsyncConnectionPool:
    """In the connection mode of production's ``database_pool``, without its statement
    timeout: races on a distant database wait longer for a lock than a request may."""
    return AsyncConnectionPool(url, min_size=1, max_size=max_size, open=False, timeout=timeout,
                               kwargs=CONNECTION_MODE)
