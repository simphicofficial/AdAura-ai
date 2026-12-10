"""LangGraph checkpoints in Postgres (D31).

The saver gets its own small pool on the worker role. Its queries name tables without a
schema, so every connection sets ``search_path`` to ``adaura_checkpoint``, the schema only the
worker can reach. The DDL is pinned in the ``campaign_planning`` migration and ``setup()`` is
never called at runtime. Connections run in autocommit with prepared statements off, which
the Supabase pooler requires.
"""

from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool

CHECKPOINT_SCHEMA = "adaura_checkpoint"


def checkpoint_pool(url: str, max_size: int = 1) -> AsyncConnectionPool:
    """Open inside the worker's event loop and close at shutdown."""
    return AsyncConnectionPool(
        url,
        min_size=0,
        max_size=max_size,
        open=False,
        timeout=10,
        kwargs={
            "autocommit": True,
            "prepare_threshold": None,
            "row_factory": dict_row,
            "connect_timeout": 5,
            "options": f"-c search_path={CHECKPOINT_SCHEMA} -c statement_timeout=5000",
        },
    )


def postgres_checkpointer(pool: AsyncConnectionPool) -> AsyncPostgresSaver:
    return AsyncPostgresSaver(pool)  # type: ignore[arg-type]
