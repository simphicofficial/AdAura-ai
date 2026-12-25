"""Read-only mode, rate limits and billing errors at the HTTP boundary."""

from typing import Annotated, Any
from uuid import uuid4

import fakeredis
import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from adaura.adapters.rate_limit import RedisRateLimiter
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.dependencies.guards import WritableMember, rate_limited
from adaura.api.errors import install_error_handlers
from adaura.domain.billing.credits import InsufficientCredits, NoCapacity, ReadOnly
from adaura.domain.billing.entitlements import (
    NO_PLAN,
    Entitlement,
    EntitlementSource,
    Usage,
    WriteMode,
)
from adaura.domain.identity.roles import MemberRole
from adaura.domain.rate_limits import Bucket, Limit

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


MEMBER = Member(uuid4(), uuid4(), uuid4(), MemberRole.OWNER, "user_A", "org_1")
READ_ONLY = Entitlement("sandbox_starter", "Starter", 3, 1, WriteMode.READ_ONLY,
                        EntitlementSource.SUBSCRIPTION)


class FakeEntitlements:
    def __init__(self, entitlement: Entitlement) -> None:
        self.entitlement = entitlement

    async def current(self, member: Member) -> Entitlement:
        return self.entitlement

    async def usage(self, member: Member) -> Usage:
        return Usage(self.entitlement, 0, 0, 0, 0, 0)


def build(entitlement: Entitlement = NO_PLAN, error: Exception | None = None) -> TestClient:
    app = FastAPI()
    install_error_handlers(app)
    app.state.entitlements = FakeEntitlements(entitlement)
    app.state.rate_limiter = RedisRateLimiter(fakeredis.FakeAsyncRedis(), "test")
    app.dependency_overrides[current_member] = lambda: MEMBER

    @app.put("/thing", dependencies=[Depends(rate_limited(Bucket.GENERATION))])
    async def write(member: WritableMember) -> dict[str, str]:
        if error is not None:
            raise error
        return {"ok": "yes"}

    @app.get("/thing")
    async def read(member: Annotated[Member, Depends(current_member)]) -> dict[str, str]:
        return {"ok": "yes"}

    return TestClient(app)


def test_read_only_blocks_writes_but_not_reads() -> None:
    client = build(READ_ONLY)
    response = client.put("/thing")
    assert response.status_code == 403 and response.json()["code"] == "read_only"
    assert client.get("/thing").status_code == 200


def test_a_spent_budget_answers_429_with_retry_after() -> None:
    client = build()
    statuses = [client.put("/thing").status_code for _ in range(11)]
    assert statuses[:10] == [200] * 10
    last = client.put("/thing")
    assert last.status_code == 429 and last.json()["code"] == "rate_limited"
    assert 1 <= int(last.headers["Retry-After"]) <= 60


@pytest.mark.parametrize(
    ("error", "status", "code"),
    [
        (ReadOnly(), 403, "read_only"),
        (InsufficientCredits(), 402, "insufficient_credits"),
        (NoCapacity(), 409, "no_capacity"),
    ],
)
def test_billing_errors_map_to_stable_codes(error: Exception, status: int, code: str) -> None:
    response = build(error=error).put("/thing")
    assert response.status_code == status and response.json()["code"] == code


async def test_the_window_slides_and_scopes_are_separate() -> None:
    limiter = RedisRateLimiter(fakeredis.FakeAsyncRedis(), "t")
    limit = Limit(2, 1)
    assert (await limiter.check("a", limit, now_ms=0)).allowed
    assert (await limiter.check("a", limit, now_ms=100)).allowed
    blocked = await limiter.check("a", limit, now_ms=200)
    assert not blocked.allowed and blocked.retry_after == 1
    assert (await limiter.check("b", limit, now_ms=200)).allowed
    assert (await limiter.check("a", limit, now_ms=1001)).allowed


async def test_an_unreachable_limiter_admits_the_request() -> None:
    class Down:
        def register_script(self, script: str) -> Any:
            async def run(**kwargs: Any) -> Any:
                raise ConnectionError("down")
            return run

    verdict = await RedisRateLimiter(Down(), "t").check("a", Limit(1, 60))  # type: ignore[arg-type]
    assert verdict.allowed
