"""Enqueue an interactive smoke task and verify its acknowledgment or database receipt."""

import argparse
import asyncio
import json
from uuid import UUID, uuid4

from adaura.adapters.postgres import database_pool
from adaura.workers.brokers import interactive, settings


async def submit(operation_id: UUID, persist: bool) -> dict[str, str]:
    url = settings.worker_database_url
    if persist and url is None:
        raise ValueError("Set ADAURA_WORKER_DATABASE_URL before using --persist.")
    # Imported here, inside the running loop: loading the tasks builds the LangGraph
    # checkpointer, which needs one.
    from adaura.workers.tasks import run_smoke

    async with asyncio.timeout(60):
        try:
            await interactive.startup()
            task = await run_smoke.kiq(str(operation_id), persist)
            result = await task.wait_result()
            if result.is_err or result.return_value != str(operation_id):
                raise RuntimeError(f"Worker failed to acknowledge operation {operation_id}.")
        finally:
            await interactive.shutdown()
        receipt = {"task_id": task.task_id, "operation_id": str(operation_id)}
        if not persist or url is None:
            return {**receipt, "status": "acknowledged"}
        async with database_pool(url.get_secret_value()) as pool:
            async with pool.connection() as connection:
                cursor = await connection.execute(
                    """select completed_at from adaura_internal.smoke_results
                       where operation_id = %s""",
                    (operation_id,),
                )
                row = await cursor.fetchone()
    if row is None:
        raise RuntimeError(f"No persisted result for smoke operation {operation_id}.")
    return {**receipt, "status": "persisted", "completed_at": row[0].isoformat()}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--operation-id", type=UUID)
    parser.add_argument(
        "--persist", action="store_true", help="Write and verify a Supabase receipt"
    )
    args = parser.parse_args()
    with asyncio.Runner(loop_factory=asyncio.SelectorEventLoop) as runner:
        print(json.dumps(runner.run(submit(args.operation_id or uuid4(), args.persist))))


if __name__ == "__main__":
    main()
