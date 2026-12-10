"""Which pool this worker process serves.

``run.serve`` sets it before the resources module loads, so each process opens only what its
pool needs: its own share of database connections, and the checkpoint pool only on the
interactive worker, the one that runs LangGraph threads.
"""

serving: str | None = None
