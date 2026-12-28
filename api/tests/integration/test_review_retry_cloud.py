"""Failed reviews, races and an input change during "retry missing", on the Supabase Cloud
test project as the real runtime roles (P3.4 push 2: FR-069, FR-122, FR-125; owner's
condition B; critical point A1).

Same roles, fixtures and evidence level as ``test_review_cloud.py``. What these scenarios
prove: a failed review is queued again only when its own time has passed (15 minutes, the
provider's reset, never for an unusable answer); a dead job does not leave a review
waiting; two approvers get one approval; a new selection racing a finishing edit never
deadlocks; and an input change withdraws an approval over a set that is running again.
"""

import asyncio
from collections.abc import Callable, Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.ai.reviewer import FixtureReviewer
from adaura.adapters.content_state import invalidate_content
from adaura.adapters.reviews import REVIEW_POLICY, REVIEW_TASK, Due, StoredReview, due_reviews
from adaura.adapters.selections import (
    Decided,
)
from adaura.adapters.storage import SupabaseStorage
from adaura.adapters.studio import RENDER_TASK
from adaura.adapters.tenancy import tenant_transaction
from adaura.domain.ai_models import next_daily_reset
from adaura.domain.campaigns.jobs import FailureClass, JobFailure
from adaura.domain.creative.generation import (
    STAGE_APPROVED,
    STAGE_GENERATING,
    STAGE_INPUT,
    STAGE_REVIEW,
    ItemKind,
    SetStatus,
    seed_of,
)
from adaura.domain.creative.review_queue import (
    RETRY_SHORT,
)
from adaura.domain.creative.selection import SelectionRefused
from adaura.domain.creative.studio import Action
from adaura.workers.review import ReviewRuntime, reconcile_reviews
from adaura.workers.runtime import TaskContext, run_durable
from tests.fixtures.tenants import Tenants
from tests.integration.review_desk import (
    DOWN,
    TEXT,
    USED_UP,
    VISUAL,
    Desk,
    Refusing,
    refused,
)
from tests.integration.test_generation_cloud import (
    GATE,
    Checkpoints,
    detail,
    stage,
)
from tests.integration.test_models_cloud import (  # noqa: F401 -- urls and tenants are fixtures
    balance,
    grant,
    member_of,
    run,
    tenants,
    urls,
)

pytestmark = pytest.mark.integration


def test_failed_reviews_wait_for_their_own_time_and_races_keep_one_true_approval(
    urls: tuple[str, str, str], tenants: Tenants  # noqa: F811
) -> None:
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner, editor = [await member_of(api, t, "a", p) for p in ("u1", "u2")]
        business = owner.business_id
        grant(urls[2], business, 8)
        d = await Desk(api, wk, storage, owner).deliver(urls[1])
        campaign = d.campaign
        now = datetime.now(UTC)

        async def due() -> list[Due]:
            return [found for found in await due_reviews(wk, 500)
                    if found.business_id == business]

        async def fails(kind: ItemKind, slot: int, script: Sequence[Any], runs: Sequence[str],
                        clock: Callable[[], datetime] | None = None,
                        judge: ReviewRuntime | None = None) -> StoredReview:
            """Run the waiting review of one item against a reviewer that fails."""
            review = await d.review_of(kind, slot)
            judge = judge or d.judge_with(FixtureReviewer(script), clock)
            assert [await judge.run(business, review.job_id) for _ in runs] == list(runs)
            return await d.review_of(kind, slot)

        # An outage: the job retries by itself, then the review waits 15 minutes. No pass of
        # the scheduler queues it before that time, and the first pass after it does.
        outage = ("retrying", "retrying", "failed")
        early = await fails(TEXT, 1, [DOWN] * 3, outage)
        assert (early.status, early.failure_code) == ("review_failed", "provider_unavailable")
        assert early.retry_at is not None
        assert timedelta(0) < early.retry_at - now - RETRY_SHORT < timedelta(minutes=5)
        assert await due() == []
        late = await fails(TEXT, 2, [DOWN] * 3, outage, lambda: now - timedelta(minutes=20))
        assert late.retry_at is not None and late.retry_at < now
        assert await due() == [Due(business, campaign, late.version_id)]

        # A used-up daily quota: no job retry, no further call from this worker process, and
        # nothing is queued before the provider's reset time.
        reviewer = FixtureReviewer([USED_UP])
        judge = d.judge_with(reviewer)
        spent = await fails(TEXT, 3, [], ["failed"], judge=judge)
        assert (spent.failure_code, spent.retry_at) == ("quota_exhausted", next_daily_reset(now))
        quiet = await fails(VISUAL, 1, [], ["failed"], judge=judge)
        assert (quiet.failure_code, quiet.retry_at) == ("quota_exhausted", spent.retry_at)
        assert len(reviewer.calls) == 1
        passed = await fails(VISUAL, 2, [USED_UP], ["failed"],
                             lambda: now - timedelta(days=2))
        assert passed.retry_at is not None and passed.retry_at < now
        # An unusable answer is never retried by itself: the member asks again.
        invalid = await fails(VISUAL, 3, ["invalid", "invalid"], ["failed"])
        assert (invalid.failure_code, invalid.retry_at) == ("review_invalid", None)
        assert sorted(found.version_id for found in await due()) == sorted(
            [late.version_id, passed.version_id])

        await reconcile_reviews(wk)
        assert await due() == []
        numbers = {(e.kind, e.slot): (e.review.number, e.review.status)
                   for e in (await d.listed()).entries}
        assert numbers == {
            (TEXT, 1): (1, "review_failed"), (TEXT, 2): (2, "pending"),
            (TEXT, 3): (1, "review_failed"), (VISUAL, 1): (1, "review_failed"),
            (VISUAL, 2): (2, "pending"), (VISUAL, 3): (1, "review_failed")}
        # The set's last waiting review had ended before the sweep: one notice, not more.
        assert await d.rows("select count(*) from adaura.notifications"
                            " where kind = 'content_reviewed'") == [(1,)]

        # A member asks again, once at a time. A job that dies for good does not leave its
        # review waiting: the next pass ends it.
        asked = await d.reviews.again(editor, campaign, invalid.version_id)
        assert await refused(d.reviews.again(owner, campaign, invalid.version_id)) == (
            "review_in_progress")

        async def dies(ctx: TaskContext) -> None:
            raise JobFailure(FailureClass.INVALID_INPUT, "worker_died", "The worker stopped.")

        assert await run_durable(wk, business, asked.job_id, REVIEW_TASK, REVIEW_POLICY,
                                 dies) == "failed"
        await reconcile_reviews(wk)
        dead = await d.review_of(VISUAL, 3)
        assert (dead.id, dead.status, dead.number) == (asked.review_id, "review_failed", 2)
        assert await d.judge.run(business, asked.job_id) == "duplicate"

        # Every failed review is asked for again and all of them finish.
        for entry in (await d.listed()).entries:
            if entry.review.status == "review_failed":
                await d.reviews.again(owner, campaign, entry.review.version_id)
        await d.reviewed_pair()

        # Two approvers at the same moment: one approval, and the other is told.
        raced = await asyncio.wait_for(asyncio.gather(
            d.decide(owner), d.decide(editor), return_exceptions=True), 60)
        won = [r for r in raced if isinstance(r, Decided)]
        lost = [r.code for r in raced if isinstance(r, SelectionRefused)]
        assert len(won) == 1 and lost in (["already_approved"], ["stale_approval"]), raced
        assert (await d.sound()).approved

        # A new selection and a finishing edit of the selected text at the same moment. Both
        # take the campaign first, so one waits for the other: nothing deadlocks, the approval
        # is withdrawn once, and what stands is consistent.
        item, shown = await d.shown(TEXT, 1)
        editing = await d.start(editor, item, Action.EDIT, {"headline": "Lawn, lightly"},
                                shown.number)
        assert "copy_in_progress" in (await d.state()).blockers
        _, second = await d.shown(TEXT, 2)
        revision = (await d.state()).choice.revision
        outcome, moved = await asyncio.wait_for(asyncio.gather(
            d.worker.run(business, editing.job_id, RENDER_TASK),
            d.selections.put(owner, campaign, None, second.id, revision),
            return_exceptions=True), 60)
        assert outcome == "succeeded"
        state = await d.sound()
        assert not state.approved and state.choice.revision == revision + 1
        if isinstance(moved, SelectionRefused):
            assert moved.code == "stale_revision"
            assert state.choice.copy_version_id == (await d.shown(TEXT, 1))[1].id
        else:
            assert state.choice.copy_version_id == second.id
        assert len(await d.withdrawals()) == 1
        assert await stage(api, owner, campaign) == STAGE_REVIEW

    run(urls, scenario, tenants)


def test_a_set_delivered_without_reviews_is_reviewed_by_the_sweep_and_can_be_approved(
    urls: tuple[str, str, str], tenants: Tenants  # noqa: F811
) -> None:
    """A set that closed without queueing its reviews: one delivered before reviews existed,
    or one whose review jobs were lost. Selecting one of its versions asks for that review at
    once (critical point A2), and the scheduler's sweep finds the rest."""
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner = await member_of(api, t, "a", "u1")
        grant(urls[2], owner.business_id, 7)

        async def nothing(*args: Any, **kwargs: Any) -> list[Any]:
            return []

        with pytest.MonkeyPatch.context() as patch:
            patch.setattr("adaura.workers.generation.queue_missing_reviews", nothing)
            d = await Desk(api, wk, storage, owner).deliver(urls[1])
        listed = await d.listed()
        assert (listed.entries, listed.unreviewed) == ((), 6)
        assert await stage(api, owner, d.campaign) == STAGE_REVIEW

        chosen = await d.select(owner, 1, None)
        assert chosen.state.blockers == ("visual_review_pending", "no_copy")
        first, = (await d.listed()).entries
        assert (first.kind, first.slot, first.review.status) == (VISUAL, 1, "pending")
        assert first.review.requested_by == owner.user_id

        await reconcile_reviews(wk)
        listed = await d.listed()
        assert (len(listed.entries), listed.unreviewed) == (6, 0)
        assert {e.review.status for e in listed.entries} == {"pending"}
        await reconcile_reviews(wk)  # a second pass queues nothing more
        assert len((await d.listed()).entries) == 6 and await d.review_calls() == 0

        await d.reviewed_pair()
        assert await d.review_calls() == 6
        assert (await d.decide(owner)).stage == STAGE_APPROVED
        assert (await d.sound()).approved

    run(urls, scenario, tenants)


def test_an_input_change_while_a_set_runs_again_withdraws_the_approval_at_once(
    urls: tuple[str, str, str], tenants: Tenants  # noqa: F811
) -> None:
    """Critical point A1. "Retry missing" puts a delivered set back to running while its ready
    items stay selected and approved. Archiving the model of an on-model campaign changes an
    input without waiting for the set, and reaches ``invalidate_content`` in that state. This
    scenario reaches the same state on a product-only campaign and calls it as that path
    does: one member transaction that takes an input away and invalidates the content."""
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner = await member_of(api, t, "a", "u1")
        business = owner.business_id
        grant(urls[2], business, 8)  # the plan 1, two of three visuals 4, the retry 2
        d = await Desk(api, wk, storage, owner).deliver(
            urls[1], lambda job: Refusing({seed_of(job, 3, a) for a in (1, 2)}), spare=True)
        campaign, set_id = d.campaign, d.set_id
        assert (await detail(d.sets, owner, campaign, set_id)).set.status is SetStatus.PARTIAL
        await d.reviewed_pair()
        assert (await d.decide(owner)).stage == STAGE_APPROVED

        # Retry missing: the set runs again and the approval over its ready items stands.
        partial = await detail(d.sets, owner, campaign, set_id)
        _, retry_job = await d.sets.retry_missing(owner, campaign, set_id,
                                                  partial.set.revision, GATE)
        assert await stage(api, owner, campaign) == STAGE_GENERATING
        assert (await d.sound()).approved

        async with tenant_transaction(api, owner) as conn:
            await conn.execute(
                "delete from adaura.campaign_creative_input_images"
                " where business_id = %s and campaign_id = %s and not is_primary",
                (business, campaign))
            assert await invalidate_content(conn, business, campaign) == ()
        state = await d.sound()
        assert (state.choice.visual_version_id, state.choice.copy_version_id) == (None, None)
        assert not state.approved and await d.withdrawals() == ["set_stale"]

        # The worker finishes what it was asked: nothing is delivered from the old inputs.
        async with Checkpoints(wk, urls[1], storage) as worker:
            await worker.generate_set(business, retry_job, set_id)
        assert (await detail(d.sets, owner, campaign, set_id)).set.status is SetStatus.STALE
        assert await stage(api, owner, campaign) == STAGE_INPUT
        assert await balance(wk, business) == 3
        assert not (await d.sound()).approved

    run(urls, scenario, tenants)
