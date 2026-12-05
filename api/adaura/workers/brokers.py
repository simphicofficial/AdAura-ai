from taskiq.serializers import JSONSerializer
from taskiq_redis import RedisAsyncResultBackend, RedisStreamBroker

from adaura.settings import WorkerSettings

settings = WorkerSettings()

# How long a message may stay unacknowledged before another consumer claims it (milliseconds).
# A claimed redelivery is harmless: the job's lease token stops a second attempt while the first
# is alive. It must still exceed the longest normal attempt so live work is not reclaimed.
IDLE_TIMEOUT_MS = {"interactive": 15 * 60_000, "publish": 15 * 60_000, "batch": 10 * 60_000}


def make_broker(pool: str) -> RedisStreamBroker:
    return RedisStreamBroker(
        url=settings.redis_url.get_secret_value(),
        queue_name=f"{settings.queue_prefix}:{pool}",
        consumer_group_name=pool,
        consumer_id="0",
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
