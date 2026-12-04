"""Run a single Taskiq receiver in its own process."""

import argparse
import asyncio
import logging
import signal
from types import FrameType

from taskiq.receiver import Receiver

from adaura.workers.brokers import brokers


async def serve(pool_name: str) -> None:
    if pool_name == "interactive":
        from adaura.workers import tasks  # noqa: F401 -- register tasks before listening
    elif pool_name == "batch":
        from adaura.workers import batch_tasks  # noqa: F401 -- register tasks before listening
    broker = brokers[pool_name]
    broker.is_worker_process = True
    stopped = asyncio.Event()

    def request_shutdown(signum: int, frame: FrameType | None) -> None:
        stopped.set()

    signal.signal(signal.SIGINT, request_shutdown)
    signal.signal(signal.SIGTERM, request_shutdown)
    receiver = Receiver(broker, max_async_tasks=4, wait_tasks_timeout=15)
    try:
        await receiver.listen(stopped)
    finally:
        await broker.shutdown()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pool", choices=list(brokers))
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    with asyncio.Runner(loop_factory=asyncio.SelectorEventLoop) as runner:
        runner.run(serve(args.pool))


if __name__ == "__main__":
    main()
