import os
import socket
from uuid import uuid4

from taskiq.serializers import JSONSerializer
from taskiq_redis import RedisAsyncResultBackend, RedisStreamBroker

from adaura.settings import WorkerSettings

settings = WorkerSettings()

# How long a message may stay unacknowledged before another consumer claims it (milliseconds).
# A claimed redelivery is harmless: the job's lease token stops a second attempt while the first
# is alive. It must still exceed the longest normal attempt so live work is not reclaimed.
IDLE_TIMEOUT_MS = {"interactive": 15 * 60_000, "publish": 15 * 60_000, "batch": 10 * 60_000}

# Where a new consumer group starts reading its stream. taskiq-redis calls this ``consumer_id``,
# but it is a stream position, not a name: "0" means from the first message, so work queued
# before the first worker started is still delivered. It must stay a valid stream ID; anything
# else makes group creation fail and the worker cannot read at all.
GROUP_START_ID = "0"

# The name this process reads under. Redis tracks unacknowledged messages per name, so each
# process needs its own. The host and process ID make it readable in XINFO CONSUMERS; the
# random part keeps it unique where replicas share both (containers often run as PID 1 on
# the same hostname).
CONSUMER_NAME = f"{socket.gethostname()}:{os.getpid()}:{uuid4().hex[:8]}"


def make_broker(pool: str) -> RedisStreamBroker:
    return RedisStreamBroker(
        url=settings.redis_url.get_secret_value(),
        queue_name=f"{settings.queue_prefix}:{pool}",
        consumer_group_name=pool,
        consumer_name=CONSUMER_NAME,
        consumer_id=GROUP_START_ID,
        idle_timeout=IDLE_TIMEOUT_MS[pool],
        unacknowledged_lock_timeout=30,
        max_connection_pool_size=8,
    )


interactive = make_broker("interactive").with_result_backend(
    RedisAsyncResultBackend(
        redis_url=settings.redis_url.get_secret_value(),
        prefix_str=f"{settings.queue_prefix}:task-result",
        result_ex_time=300,
        serializer=JSONSerializer(),
    )
)
publish = make_broker("publish")
batch = make_broker("batch")
brokers = {"interactive": interactive, "publish": publish, "batch": batch}
