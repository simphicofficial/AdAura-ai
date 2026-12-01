from psycopg_pool import AsyncConnectionPool


def database_pool(url: str) -> AsyncConnectionPool:
    """Open inside the event loop that owns this process and close at shutdown."""
    return AsyncConnectionPool(
        url,
        min_size=0,
        max_size=4,
        open=False,
        timeout=2,
        kwargs={"connect_timeout": 2, "options": "-c statement_timeout=3000"},
    )
