"""Starting Taskiq brokers when Redis may answer a few seconds late.

The scheduler and every consumer start their brokers through ``start_brokers``. On the
deployed VMs (D45) a worker on one machine can start before Redis on the other is ready;
a reboot or a short network blip must not leave a pool down.
"""

import asyncio
import logging
from collections.abc import Awaitable, Callable, Iterable
from typing import Protocol

log = logging.getLogger("adaura.workers.startup")


class Startable(Protocol):
    async def startup(self) -> None: ...


# How often a broker's start is tried before the process gives up, and the longest wait
# between two tries. A Redis that stays away still ends the process, for its supervisor
# (Docker's restart policy) to start it again.
STARTUP_ATTEMPTS = 5
STARTUP_WAIT = 8.0


async def start_brokers(brokers: Iterable[Startable], attempts: int = STARTUP_ATTEMPTS,
                        pause: Callable[[float], Awaitable[None]] = asyncio.sleep) -> None:
    """Start every broker, trying each again after 1, 2, 4 and 8 seconds."""
    for broker in brokers:
        for attempt in range(1, attempts + 1):
            try:
                await broker.startup()
                break
            except Exception as error:  # noqa: BLE001 -- any connection failure is tried again
                if attempt == attempts:
                    raise
                log.warning("broker start failed (attempt %s of %s): %s", attempt, attempts,
                            type(error).__name__)
                await pause(min(2.0 ** (attempt - 1), STARTUP_WAIT))
