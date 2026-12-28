"""Reviews, the selection and G2 on the Supabase Cloud test project as the real runtime roles
(P3.4 push 2: FR-048, FR-064, FR-069 to FR-077, FR-122; D42, D44).

The stores run as ``adaura_api``; the review worker, the studio worker and the scheduler's
review pass run as ``adaura_worker`` against real Supabase Storage. The reviewer, the image
models and the copy writer are the fixtures, so this is ``cloud`` evidence for our logic and
not evidence of any model's judgement. Needs the ``content_review`` migration, the storage
settings and ``ADAURA_TEST_OPS_DATABASE_URL``. Every file a test stores is deleted again.
Never ``postgres``.

What these scenarios prove that fakes cannot: the database withdraws an approval by itself
whenever what it names changes; the two invariants of ``domain/creative/selection.py`` hold
after every step (``Desk.sound``); the SQL fingerprint is the Python one; each role is held
to its grants; and the lock order campaign, set, item, selection, approval survives a race.
"""

import asyncio
import time
from typing import Any
from uuid import UUID, uuid4

import pytest
from psycopg_pool import AsyncConnectionPool

from adaura.adapters.ai.reviewer import FixtureReviewer
from adaura.adapters.jobs import PostgresJobStore
from adaura.adapters.selections import (
    ContentNotApproved,
    approved_content,
)
from adaura.adapters.storage import SupabaseStorage
from adaura.adapters.studio import GENERATE_TASK
from adaura.adapters.tenancy import tenant_transaction
from adaura.domain.creative.assets import AssetKind
from adaura.domain.creative.generation import (
    STAGE_APPROVED,
    STAGE_INPUT,
    STAGE_REVIEW,
)
from adaura.domain.creative.selection import selection_fingerprint
from adaura.domain.creative.studio import Action, operation_key
from adaura.workers.review import reconcile_reviews
from tests.fixtures.tenants import Tenants
from tests.integration.processes import own_queue, succeeded
from tests.integration.review_desk import (
    BUSY,
    TEXT,
    VISUAL,
    Desk,
    Refusing,
    refused,
)
from tests.integration.test_generation_cloud import (
    detail,
    holds,
    item_gate,
    stage,
    studio_worker,
)
from tests.integration.test_models_cloud import (  # noqa: F401 -- urls and tenants are fixtures
    as_member,
    as_worker,
    balance,
    grant,
    member_of,
    ready_upload,
    run,
    tenants,
    urls,
)
from tests.integration.test_studio_cloud import DISCOUNT

pytestmark = pytest.mark.integration


def test_content_is_reviewed_selected_approved_and_every_change_withdraws_the_approval(
    urls: tuple[str, str, str], tenants: Tenants  # noqa: F811
) -> None:
    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner, editor, viewer = [await member_of(api, t, "a", p) for p in ("u1", "u2", "u3")]
        owner_b = await member_of(api, t, "b", "u4")
        business = owner.business_id
        grant(urls[2], business, 12)  # the plan 1, three visuals 6, a rewrite 1, an edit 2
        d = await Desk(api, wk, storage, owner).deliver(urls[1])
        campaign, selections = d.campaign, d.selections
        plan_version = (await detail(d.sets, owner, campaign, d.set_id)).set.plan_version_id

        # The set closed: one review is waiting for every version it shows, asked for by
        # nobody (FR-069), and the campaign waits at content review.
        listed = await d.listed(viewer)
        assert len(listed.entries) == 6 and listed.unreviewed == 0
        assert {(e.review.status, e.review.number, e.review.requested_by)
                for e in listed.entries} == {("pending", 1, None)}
        assert {e.review.plan_version_id for e in listed.entries} == {plan_version}
        assert await stage(api, owner, campaign) == STAGE_REVIEW
        assert (await d.sound()).selection_id is None

        # Nothing unreviewed can be approved, through the store or past it.
        (_, v1), (_, t1) = await d.shown(VISUAL, 1), await d.shown(TEXT, 1)
        assert await refused(selections.put(viewer, campaign, v1.id, t1.id, 0)) == "forbidden"
        assert await refused(selections.put(owner_b, campaign, v1.id, t1.id, 0)) == "not_found"
        assert await refused(selections.put(editor, campaign, t1.id, None, 0)) == (
            "selection_invalid")
        first = await selections.put(editor, campaign, v1.id, t1.id, 0)
        assert (first.state.choice.revision, first.approval_withdrawn) == (1, False)
        assert first.state.blockers == ("visual_review_pending", "copy_review_pending")
        assert first.state.fingerprint is None and not first.state.ready_for_approval
        assert await refused(selections.put(owner, campaign, v1.id, None, 0)) == "stale_revision"
        for decision in ("approved", "rejected"):
            assert await refused(selections.decide(owner, campaign, 1, "0" * 64, decision,
                                                   None)) == "selection_invalid"
        chosen = first.state.selection_id
        g2 = ("insert into adaura.approvals (business_id, campaign_id, gate, target_id,"
              " target_version, fingerprint, decision) values (%s, %s, 'g2', %s, 1, %s,"
              " 'approved')")
        assert await as_member(api, owner, g2, business, campaign, chosen, "0" * 64) == "AD006"

        # The database's own rules for each role.
        waiting = await d.review_of(VISUAL, 1)
        ended = ("update adaura.content_reviews set status = 'reviewed', score = %s,"
                 " explanation = 'x', recommendation_kind = 'instruct',"
                 " recommendation_text = 'y' where id = %s")
        for denied in (
            await as_member(api, owner, ended, 9, waiting.id),
            await as_member(api, owner, "delete from adaura.content_reviews"),
            await as_member(api, owner, "delete from adaura.content_selections"),
            await as_member(api, owner, "update adaura.content_selections set revision = 9"),
            await as_member(api, owner, "update adaura.recommendation_decisions"
                                        " set voided_at = now()"),
            await as_worker(wk, business, g2, business, campaign, chosen, "0" * 64),
            await as_worker(wk, business,
                            "update adaura.content_selections set visual_version_id = null"),
            await as_worker(wk, business,
                            "insert into adaura.recommendation_decisions (id) values (%s)",
                            uuid4()),
        ):
            assert denied == "42501"
        assert await as_member(
            api, viewer, "insert into adaura.content_reviews (id, business_id, campaign_id,"
            " version_id, job_id) values (%s, %s, %s, %s, %s)", uuid4(), business, campaign,
            v1.id, waiting.job_id) == "AD007"
        for score in (0, 11):
            assert await as_worker(wk, business, ended, score, waiting.id) == "23514"
        assert await as_member(api, owner, "update adaura.campaigns set stage ="
                               " 'content_approved' where id = %s", campaign) == "AD006"

        # Nobody decides: the scheduler's passes run and nothing moves (FR-122).
        await reconcile_reviews(wk)
        assert await stage(api, owner, campaign) == STAGE_REVIEW
        assert {e.review.status for e in (await d.listed()).entries} == {"pending"}

        # The reviews: a score, a reason and exactly one recommendation each, one notice to
        # the member who asked for the set. They run side by side while the first model is busy
        # for half of them, and still every score of the campaign is of one model (D58).
        first, backup = FixtureReviewer([BUSY] * 3), FixtureReviewer()
        first.model, backup.model = "first-reviewer", "backup-reviewer"
        await d.judge_together(d.judge_with(first, backup=backup))
        done = [entry.review for entry in (await d.listed()).entries]
        [(scorer,)] = await d.rows("select distinct model from adaura.content_reviews")
        assert len(done) == 6 and scorer in (first.model, backup.model)
        calls = await d.review_calls()
        assert calls == len(first.calls) + len(backup.calls) >= 6 + 3
        for review in done:
            assert review.status == "reviewed" and review.score in range(1, 11)
            assert review.explanation and review.recommendation_kind
            assert review.recommendation_text and review.policy_checklist
        assert await d.judge.run(business, done[0].job_id) == "duplicate"
        listed = await d.listed(viewer)
        assert [e.prioritized for e in listed.entries].count(True) == 1
        assert await d.rows(
            "select count(*), min(recipient_user_id::text) from adaura.notifications"
            " where kind = 'content_reviewed'") == [(1, str(owner.user_id))]
        assert await refused(d.reviews.again(editor, campaign, v1.id)) == "already_reviewed"

        # What an approval names: the database's recipe is the Python one, and changing any
        # input, or swapping the two versions, gives another value.
        state = await d.sound()
        assert state.ready_for_approval and state.blockers == ()
        assert state.visual_review is not None and state.copy_review is not None
        inputs = [campaign, v1.id, t1.id, state.visual_review.id, state.copy_review.id,
                  plan_version]
        assert selection_fingerprint(*inputs) == state.fingerprint
        for position in range(len(inputs)):
            other = [*inputs[:position], uuid4(), *inputs[position + 1:]]
            assert selection_fingerprint(*other) != state.fingerprint
        assert selection_fingerprint(campaign, t1.id, v1.id, *inputs[3:]) != state.fingerprint

        # G2: only an Owner or Editor, only on what they saw, only once.
        seen = state.fingerprint
        assert seen is not None
        assert await refused(selections.decide(viewer, campaign, 1, seen, "approved",
                                               None)) == "forbidden"
        assert await refused(selections.decide(owner_b, campaign, 1, seen, "approved",
                                               None)) == "not_found"
        for revision, fingerprint in ((2, seen), (1, "0" * 64)):
            assert await refused(selections.decide(owner, campaign, revision, fingerprint,
                                                   "approved", None)) == "stale_approval"
        rejected = await d.decide(editor, "rejected", "Warmer light, please.")
        assert (rejected.stage, rejected.approval.feedback) == (
            STAGE_REVIEW, "Warmer light, please.")
        assert await stage(api, owner, campaign) == STAGE_REVIEW
        approved = await d.decide(owner)
        assert approved.stage == STAGE_APPROVED and approved.approval.target_id == chosen
        assert await stage(api, viewer, campaign) == STAGE_APPROVED
        assert await refused(d.decide(editor)) == "already_approved"
        async with tenant_transaction(api, owner) as conn:
            content = await approved_content(conn, business, campaign)
        assert (content.visual.id, content.copy.id) == (v1.id, t1.id)
        assert (content.approval.id, content.plan_version_id) == (
            approved.approval.id, plan_version)
        assert (await d.sound()).approved

        # An unselected item changes: the approval stands. Its overlay is reviewed from the
        # picture it was drawn from, with no model call.
        _, drawn = await d.do(editor, VISUAL, 2, Action.OVERLAY, DISCOUNT)
        source = next(r for r in done if r.version_id == drawn.parent_version_id)
        reused, = await d.judge_all()
        assert (reused.status, reused.reused_from) == ("reviewed", source.id)
        assert await d.review_calls() == calls and (await d.sound()).approved

        # The selected text is edited: the selection follows it, the approval is withdrawn in
        # the worker's own transaction, and the new text needs its review before a new G2.
        edit, edited = await d.do(editor, TEXT, 1, Action.EDIT,
                                  {"headline": "Lawn for every day"})
        state = await d.sound()
        assert (state.choice.copy_version_id, state.choice.revision) == (edited.id, 2)
        assert not state.approved and state.blockers == ("copy_review_pending",)
        assert await stage(api, owner, campaign) == STAGE_REVIEW
        assert await d.withdrawals() == ["item_changed"]
        assert await d.rows("select count(*) from adaura.progress_events where job_id = %s"
                            " and event_type = 'approval_withdrawn'", edit.job_id) == [(1,)]
        async with tenant_transaction(api, owner) as conn:
            with pytest.raises(ContentNotApproved):
                await approved_content(conn, business, campaign)
        assert await refused(selections.decide(owner, campaign, 1, seen, "approved",
                                               None)) == "selection_invalid"
        # Its review goes to the model that scored the campaign, although that one is the
        # backup now and the first is free.
        ready, same = FixtureReviewer(), FixtureReviewer()
        ready.model, same.model = "other-reviewer", scorer
        fresh, = await d.judge_all(d.judge_with(ready, backup=same))
        assert (fresh.version_id, fresh.reused_from) == (edited.id, None)
        assert (ready.calls, len(same.calls)) == ([], 1)
        assert await d.review_calls() == calls + 1
        assert await refused(selections.decide(owner, campaign, 1, seen, "approved",
                                               None)) == "stale_approval"
        assert (await d.decide(editor)).stage == STAGE_APPROVED

        # A crop of the selected visual withdraws it again; its review needs no model call.
        _, cropped = await d.do(editor, VISUAL, 1, Action.CROP, {"aspect": "1:1"})
        state = await d.sound()
        assert (state.choice.visual_version_id, state.approved) == (cropped.id, False)
        again, = await d.judge_all()
        assert again.reused_from == next(
            r.id for r in done if r.version_id == cropped.parent_version_id)
        assert await d.review_calls() == calls + 1
        assert (await d.decide(owner)).stage == STAGE_APPROVED

        # Selecting another version withdraws it; selecting the same pair again does not.
        other = await d.select(owner, 2, None)
        assert other.approval_withdrawn and not other.state.approved
        assert (await d.withdrawals())[-1] == "selection_changed"
        same = await d.select(editor, 2, 1)
        assert (same.approval_withdrawn, same.state.choice.revision) == (
            False, other.state.choice.revision)
        assert (await d.decide(owner)).stage == STAGE_APPROVED
        assert not (await d.select(owner, 2, 1)).approval_withdrawn
        assert (await d.sound()).approved

        # Recommendations. Rejecting stores a decision and changes nothing else.
        third = await d.review_of(TEXT, 3)
        _, kept = await d.shown(TEXT, 3)
        await d.reviews.reject(editor, campaign, third.id)
        assert (await d.shown(TEXT, 3))[1].id == kept.id
        entry = next(e for e in (await d.listed()).entries if e.review.id == third.id)
        assert entry.decision == "rejected"
        assert await refused(d.reviews.reject(owner, campaign, third.id)) == "already_decided"
        assert await refused(d.store.accept(owner, campaign, third.id, item_gate)) == (
            "already_decided")
        # Accepting starts the paid action the review names; its result is reviewed.
        second = await d.review_of(TEXT, 2)
        credits = await balance(wk, business)
        accepted = await d.store.accept(editor, campaign, second.id, item_gate)
        assert accepted.credits == 1 and await balance(wk, business) == credits - 1
        assert await d.worker.run(business, accepted.job_id, GENERATE_TASK) == "succeeded"
        _, rewritten = await d.shown(TEXT, 2)
        assert (rewritten.origin, rewritten.job_id) == ("recommendation", accepted.job_id)
        assert (await d.review_of(TEXT, 2)).status == "pending"
        assert await refused(d.store.accept(editor, campaign, second.id, item_gate)) in (
            "already_decided", "stale_version")
        # An accepted action that fails costs nothing and can be decided again.
        picture = await d.review_of(VISUAL, 3)
        failing = await d.store.accept(owner, campaign, picture.id, item_gate)
        assert await studio_worker(wk, storage, Refusing()).run(
            business, failing.job_id, GENERATE_TASK) == "failed"
        assert await holds(wk, business, failing.job_id) == [
            (operation_key(failing.job_id), "released")]
        assert await balance(wk, business) == credits - 1
        assert await d.rows("select decision, voided_at is not null from"
                            " adaura.recommendation_decisions where review_id = %s",
                            picture.id) == [("accepted", True)]
        retried = await d.store.accept(owner, campaign, picture.id, item_gate)
        assert await d.worker.run(business, retried.job_id, GENERATE_TASK) == "succeeded"
        assert (await d.sound()).approved  # none of these items is selected

        # An input changes: the sets are stale, the selection is cleared, the approval is
        # withdrawn in the member's own transaction, and the history still reads (FR-094).
        current = await d.assets.creative_input(owner, campaign)
        await d.assets.save_creative_input(owner, campaign, [d.product], d.product,
                                           current.revision)
        assert (await d.sound()).approved  # saving the same inputs again changes nothing
        extra = await ready_upload(d.assets, wk, storage, owner, AssetKind.PRODUCT, 200)
        current = await d.assets.creative_input(owner, campaign)
        await d.assets.save_creative_input(owner, campaign, [d.product, extra], extra,
                                           current.revision)
        state = await d.sound()
        assert (state.choice.visual_version_id, state.choice.copy_version_id) == (None, None)
        assert not state.approved and state.blockers[:2] == ("no_visual", "no_copy")
        assert await stage(api, owner, campaign) == STAGE_INPUT
        assert (await d.withdrawals())[-1] == "set_stale"
        assert (await d.listed(viewer)).entries == ()
        history = await d.store.content_history(viewer, campaign, None, 50)
        # Six generated versions, an overlay, an edit, a crop and two accepted
        # recommendations; the action that failed stored nothing.
        assert history is not None and len(history.entries) == 11
        assert history.next_cursor is None

    run(urls, scenario, tenants)


def test_the_website_link_is_approved_with_the_ad_and_a_new_one_withdraws_it(
    urls: tuple[str, str, str], tenants: Tenants  # noqa: F811
) -> None:
    """FR-055, FR-077, D64: the page the ad opens is part of what a G2 approval names."""

    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner, editor = [await member_of(api, t, "a", p) for p in ("u1", "u2")]
        grant(urls[2], owner.business_id, 9)
        d = await Desk(api, wk, storage, owner).deliver(urls[1])
        plain = await d.reviewed_pair()
        link, revision = "https://shop.example.com/lawn?size=m", plain.choice.revision

        async def name(url: str, at: int) -> Any:
            return await d.selections.put(editor, d.campaign, None, None, at, url)

        # An approval without a link, as every one before D64, stands until a page is named.
        await d.decide(owner)
        assert (await d.sound()).approved
        named = await name(link, revision)
        assert named.approval_withdrawn and named.state.choice.revision == revision + 1
        state = await d.sound()
        assert not state.approved and state.fingerprint not in (None, plain.fingerprint)

        await d.decide(owner)
        same = await name(link, revision + 1)
        assert not same.approval_withdrawn and (await d.sound()).approved
        async with tenant_transaction(api, owner) as conn:
            content = await approved_content(conn, owner.business_id, d.campaign)
        assert content.destination_url == link

        # The selected text changes: the selection follows it and keeps the page.
        await d.do(editor, TEXT, 1, Action.EDIT, {"headline": "Lawn for every day"})
        state = await d.sound()
        assert not state.approved and state.choice.destination_url == link
        assert await d.withdrawals() == ["selection_changed", "item_changed"]
        for denied, code in (
            (await as_member(api, owner, "update adaura.content_selections set"
                             " destination_url = 'javascript:alert(1)'"), "23514"),
            (await as_worker(wk, owner.business_id, "update adaura.content_selections set"
                             " destination_url = null"), "42501"),
        ):
            assert denied == code

    run(urls, scenario, tenants)


def test_the_queue_delivers_reviews_to_the_batch_worker(
    urls: tuple[str, str, str], tenants: Tenants  # noqa: F811
) -> None:
    """The whole road with real processes on the fixture models (critical point B6): the
    interactive worker closes the set and queues its reviews, the scheduler relays them to
    Redis, and the batch worker reviews them. Without a batch worker nothing here finishes."""

    async def scenario(api: AsyncConnectionPool, wk: AsyncConnectionPool,
                       storage: SupabaseStorage, t: Tenants) -> None:
        owner = await member_of(api, t, "a", "u1")
        grant(urls[2], owner.business_id, 7)
        d = Desk(api, wk, storage, owner)
        jobs = PostgresJobStore(api)

        async def generated(job_id: UUID) -> None:
            """Wait for the real interactive worker to finish the set's job."""
            await succeeded(jobs, owner, job_id, 300)

        await d.deliver(urls[1], wait=generated)
        # The scheduler relays whatever earlier tests left queued, for businesses that are
        # gone by now; the batch worker ends those without a call before it reaches ours. After
        # a whole suite that was 90 reviews, 5 seconds each from far away (28 December 2026).
        deadline = time.monotonic() + 900
        while time.monotonic() < deadline:
            listed = await d.listed()
            if listed.entries and all(e.review.done for e in listed.entries):
                break
            await asyncio.sleep(2)
        assert [e.review.status for e in listed.entries] == ["reviewed"] * 6
        assert await d.review_calls() == 6
        await d.select(owner, 1, 1)
        assert (await d.decide(owner)).stage == STAGE_APPROVED
        assert (await d.sound()).approved

    with own_queue() as queue:
        queue.start_workers("interactive", "batch")
        run(urls, scenario, tenants)
