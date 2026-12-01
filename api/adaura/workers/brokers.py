from taskiq.serializers import JSONSerializer
from taskiq_redis import RedisAsyncResultBackend, RedisStreamBroker

from adaura.settings import WorkerSettings

settings = WorkerSettings()


def make_broker(pool: str) -> RedisStreamBroker:
    return RedisStreamBroker(
        url=settings.redis_url.get_secret_value(),
        queue_name=f"{settings.queue_prefix}:{pool}",
        consumer_group_name=pool,
        consumer_id="0",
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
