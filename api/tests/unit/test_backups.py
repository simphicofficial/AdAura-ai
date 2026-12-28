"""The backup rule (D58): when another model is asked, when it must not be, and what is
remembered between calls."""

from dataclasses import dataclass, field
from datetime import datetime, timedelta

import pytest

from adaura.adapters.ai.provider_errors import (
    GONE,
    OUTPUT_INVALID,
    QUOTA_EXHAUSTED,
    RATE_LIMITED,
    REFUSED,
    UNAVAILABLE,
)
from adaura.workers.backups import GONE_FOR, Availability, Lineup, ask
from tests.unit.creative_fakes import NOW

pytestmark = pytest.mark.anyio


class Failed(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass
class Fake:
    model: str
    provider: str = "gemini"
    # What each call does, in turn: a failure code, or None for an answer.
    script: list[str | None] = field(default_factory=list)


class Desk:
    """One worker process with a clock, and a record of every call made."""

    def __init__(self, *models: Fake) -> None:
        self.now: datetime = NOW
        self.availability = Availability(lambda: self.now)
        self.lineup = Lineup(*models, availability=self.availability)
        self.asked: list[str] = []
        self.room = True

    async def call(self, model: Fake) -> str:
        self.asked.append(model.model)
        code = model.script.pop(0) if model.script else None
        if code is not None:
            raise Failed(code)
        return model.model

    async def allowed(self) -> bool:
        return self.room

    async def ask(self, only: str | None = None) -> str:
        """The model that answered, or the failure code; ``asked`` starts empty each time."""
        self.asked.clear()
        try:
            return await ask(self.lineup, self.call, self.allowed, only)
        except Failed as failed:
            return failed.code


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


def pair(*first: str | None, backup: tuple[str | None, ...] = (),
         provider: str = "gemini") -> Desk:
    return Desk(Fake("one", provider, list(first)), Fake("two", provider, list(backup)))


# When another model is asked -----------------------------------------------------------------


async def test_the_backup_is_not_asked_while_the_first_answers() -> None:
    desk = pair()
    assert (await desk.ask(), desk.asked) == ("one", ["one"])


@pytest.mark.parametrize("code", [RATE_LIMITED, QUOTA_EXHAUSTED, UNAVAILABLE, GONE])
async def test_a_model_that_cannot_answer_is_followed_by_its_backup(
        code: str, caplog: pytest.LogCaptureFixture) -> None:
    desk = pair(code)
    assert (await desk.ask(), desk.asked) == ("two", ["one", "two"])
    assert f"ai_backup_used provider=gemini model=two after={code}" in caplog.text


@pytest.mark.parametrize("code", [REFUSED, OUTPUT_INVALID, "generation_unavailable", "other"])
async def test_a_refusal_or_a_bad_answer_is_never_taken_to_another_model(code: str) -> None:
    desk = pair(code)
    assert (await desk.ask(), desk.asked) == (code, ["one"])


async def test_a_refusal_of_the_backup_is_final_too() -> None:
    desk = Desk(Fake("one", script=[RATE_LIMITED]), Fake("two", script=[REFUSED]), Fake("three"))
    assert (await desk.ask(), desk.asked) == (REFUSED, ["one", "two"])


async def test_an_error_without_a_code_is_a_bug_and_is_not_hidden() -> None:
    desk = pair()

    async def broken(model: Fake) -> str:
        desk.asked.append(model.model)
        raise RuntimeError("bug")

    with pytest.raises(RuntimeError):
        await ask(desk.lineup, broken, desk.allowed)
    assert desk.asked == ["one"]


async def test_no_backup_is_asked_once_the_daily_cap_is_reached() -> None:
    desk = pair(RATE_LIMITED)
    desk.room = False
    assert (await desk.ask(), desk.asked) == (RATE_LIMITED, ["one"])


@pytest.mark.parametrize(("first", "second", "reason"), [
    (QUOTA_EXHAUSTED, RATE_LIMITED, RATE_LIMITED),  # a short wait beats waiting for tomorrow
    (GONE, UNAVAILABLE, UNAVAILABLE),
    (UNAVAILABLE, GONE, UNAVAILABLE),
    (GONE, QUOTA_EXHAUSTED, QUOTA_EXHAUSTED),
    (GONE, GONE, GONE),
])
async def test_when_nobody_answers_the_shortest_wait_is_the_reason(first: str, second: str,
                                                                   reason: str) -> None:
    desk = pair(first, backup=(second,))
    assert (await desk.ask(), desk.asked) == (reason, ["one", "two"])


# What is remembered --------------------------------------------------------------------------


async def test_a_used_up_model_is_left_alone_until_its_reset() -> None:
    desk = pair(QUOTA_EXHAUSTED)
    await desk.ask()
    assert (await desk.ask(), desk.asked) == ("two", ["two"])
    assert desk.lineup.spent_until() is None  # the backup can still answer
    desk.now = NOW + timedelta(days=1)
    assert (await desk.ask(), desk.asked) == ("one", ["one"])


async def test_a_busy_model_is_asked_first_again_the_next_time() -> None:
    desk = pair(RATE_LIMITED)
    await desk.ask()
    assert (await desk.ask(), desk.asked) == ("one", ["one"])


async def test_work_can_wait_when_every_model_is_used_up() -> None:
    desk = pair(QUOTA_EXHAUSTED, backup=(QUOTA_EXHAUSTED,))
    assert await desk.ask() == QUOTA_EXHAUSTED
    assert desk.lineup.spent_until() == datetime(2026, 12, 8, 8, 5, tzinfo=NOW.tzinfo)
    # Work that does not wait asks the first one, so a changed limit is noticed.
    assert (await desk.ask(), desk.asked) == ("one", ["one"])


async def test_one_daily_amount_for_all_of_a_providers_models_stops_them_all() -> None:
    """Cloudflare counts one amount for the account, so its other model has none left either."""
    desk = pair(QUOTA_EXHAUSTED, QUOTA_EXHAUSTED, provider="cloudflare")
    for _ in range(2):
        assert (await desk.ask(), desk.asked) == (QUOTA_EXHAUSTED, ["one"])
    assert desk.lineup.spent_until() == datetime(2026, 12, 8, 0, 5, tzinfo=NOW.tzinfo)


async def test_kinds_of_work_share_what_is_known_about_a_model() -> None:
    desk = pair(QUOTA_EXHAUSTED)
    await desk.ask()
    other = Lineup(Fake("one"), Fake("two"), availability=desk.availability)
    desk.asked.clear()
    assert await ask(other, desk.call, desk.allowed) == "two" and desk.asked == ["two"]


async def test_a_model_that_is_gone_is_looked_for_again_after_a_while() -> None:
    desk = pair(GONE)
    await desk.ask()
    assert (await desk.ask(), desk.asked) == ("two", ["two"])
    desk.now = NOW + GONE_FOR
    assert (await desk.ask(), desk.asked) == ("one", ["one"])


async def test_a_gone_backup_does_not_hide_that_the_first_can_answer_tomorrow() -> None:
    desk = pair(QUOTA_EXHAUSTED, QUOTA_EXHAUSTED, backup=(GONE,))
    assert await desk.ask() == QUOTA_EXHAUSTED
    assert await desk.ask() == QUOTA_EXHAUSTED
    assert desk.lineup.spent_until() is not None


# Work that keeps to one model ----------------------------------------------------------------


@pytest.mark.parametrize("code", [RATE_LIMITED, QUOTA_EXHAUSTED, UNAVAILABLE])
async def test_work_that_keeps_to_one_model_waits_for_it(code: str) -> None:
    desk = pair(backup=(code,))
    assert (await desk.ask("two"), desk.asked) == (code, ["two"])
    assert (desk.lineup.spent_until("two") is not None) is (code == QUOTA_EXHAUSTED)
    assert desk.lineup.spent_until() is None


async def test_work_goes_on_with_another_model_only_when_its_own_is_gone() -> None:
    desk = pair(backup=(GONE,))
    assert desk.lineup.keeps("two")
    assert (await desk.ask("two"), desk.asked) == ("one", ["two", "one"])
    assert not desk.lineup.keeps("two")
    alone = Desk(Fake("one", script=[GONE, GONE]))
    assert (await alone.ask("one"), alone.asked) == (GONE, ["one"])


async def test_a_model_that_is_no_longer_configured_holds_nothing_back() -> None:
    desk = pair(RATE_LIMITED)
    assert not desk.lineup.keeps("three") and not desk.lineup.keeps(None)
    assert (await desk.ask("three"), desk.asked) == ("two", ["one", "two"])


def test_an_attempt_has_time_for_every_model() -> None:
    assert Lineup(Fake("one")).attempt_limit(2) == 180.0
    assert pair().lineup.attempt_limit(2) == 330.0
