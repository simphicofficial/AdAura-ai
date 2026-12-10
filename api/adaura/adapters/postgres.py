from psycopg_pool import AsyncConnectionPool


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
        kwargs={"connect_timeout": 5, "options": "-c statement_timeout=3000"},
    )
