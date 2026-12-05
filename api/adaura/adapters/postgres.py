from psycopg_pool import AsyncConnectionPool


def database_pool(url: str) -> AsyncConnectionPool:
    """Open inside the event loop that owns this process and close at shutdown.

    A new TLS connection through the Supabase pooler can take about 2 s from a distant client,
    so waiting for a connection allows 10 s and each connect attempt 5 s.
    """
    return AsyncConnectionPool(
        url,
        min_size=0,
        max_size=4,
        open=False,
        timeout=10,
        kwargs={"connect_timeout": 5, "options": "-c statement_timeout=3000"},
    )
