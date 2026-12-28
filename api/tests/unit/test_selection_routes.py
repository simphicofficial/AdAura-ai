"""The selection and the G2 decision over HTTP (FR-048, FR-064, FR-077, FR-122; D42), on
in-memory stores that apply the real rules. What withdraws an approval is decided by the
database; ``tests/integration/test_review_cloud.py`` proves that, and the fakes here follow
the same pure model (``domain/creative/selection.py``)."""


from dataclasses import replace
from typing import Any, get_args
from uuid import UUID, uuid4

import pytest

from adaura.api.approvals import SELECTION_REFUSALS
from adaura.domain.creative.generation import STAGE_REVIEW
from adaura.domain.creative.selection import STAGE_APPROVED, SelectionRefusal
from adaura.domain.identity.roles import MemberRole
from tests.unit.review_route_desk import BASE, TEXT, VISUAL, Desk

# Selection -----------------------------------------------------------------------------------


def test_nothing_is_selected_at_first(desk: Desk) -> None:
    seen = desk.selection()
    assert (seen["id"], seen["revision"], seen["fingerprint"]) == (None, 0, None)
    assert seen["blockers"] == ["no_visual", "no_copy"]
    assert seen["ready_for_approval"] is False and seen["decisions"] == []


def test_selecting_one_side_is_stored_and_reported_as_incomplete(reviewed: Desk) -> None:
    answer = reviewed.select(text=None)
    assert answer.status_code == 200, answer.json()
    body = answer.json()
    assert body["revision"] == 1 and body["approval_withdrawn"] is False
    assert body["visual"]["version_id"] == reviewed.shown(VISUAL)
    assert body["visual"]["review_status"] == "reviewed"
    assert body["blockers"] == ["no_copy"] and body["fingerprint"] is None


def test_the_set_shows_each_items_review_and_what_is_selected(desk: Desk) -> None:
    assert all(item["review"] is None and item["selected"] is False for item in desk.items())
    assert desk.select(text=None).status_code == 200  # an unreviewed visual: its review is queued
    first = desk.items()[VISUAL]
    assert first["selected"] is True
    assert (first["review"]["status"], first["review"]["score"]) == ("pending", None)
    desk.reviews.review_shown()
    items = desk.items()
    assert [item["selected"] for item in items].count(True) == 1
    assert all(item["review"]["status"] == "reviewed" and 1 <= item["review"]["score"] <= 10
               for item in items)
    assert items[VISUAL]["review"]["id"] == desk.selection()["visual"]["review_id"]


def test_a_reviewed_pair_is_ready_for_approval(reviewed: Desk) -> None:
    body = reviewed.select().json()
    assert body["blockers"] == [] and body["ready_for_approval"] is True
    assert len(body["fingerprint"]) == 64
    assert body["prioritized_review_id"] == body["visual"]["review_id"]
    assert reviewed.selection() == {k: v for k, v in body.items() if k != "approval_withdrawn"}


def test_selecting_an_unreviewed_version_asks_for_its_review(desk: Desk) -> None:
    body = desk.select().json()
    assert body["blockers"] == ["visual_review_pending", "copy_review_pending"]
    assert len(desk.reviews.rows) == 2


@pytest.mark.parametrize(("body", "reason"), [
    (lambda d: {"visual_version_id": d.shown(TEXT)}, "wrong_kind"),
    (lambda d: {"copy_version_id": d.shown(VISUAL)}, "wrong_kind"),
], ids=["text-as-visual", "visual-as-text"])
def test_a_version_of_the_wrong_kind_cannot_be_selected(reviewed: Desk, body: Any,
                                                        reason: str) -> None:
    answer = reviewed.send("PUT", "selection", {"expected_revision": 0, **body(reviewed)})
    assert (answer.status_code, answer.json()["code"]) == (409, "selection_invalid")
    assert answer.json()["reasons"] == [reason]
    assert reviewed.selection()["revision"] == 0


def test_a_version_no_longer_shown_cannot_be_selected(reviewed: Desk) -> None:
    earlier = reviewed.shown(TEXT)
    reviewed.edit_text()
    answer = reviewed.send("PUT", "selection",
                           {"expected_revision": 0, "copy_version_id": earlier})
    assert answer.json()["reasons"] == ["not_shown"]


def test_a_version_of_a_stale_set_cannot_be_selected(reviewed: Desk) -> None:
    version = reviewed.shown(VISUAL)
    reviewed.sets.state = replace(reviewed.sets.state, brand_version=2)
    answer = reviewed.send("PUT", "selection",
                           {"expected_revision": 0, "visual_version_id": version})
    assert answer.json()["reasons"] == ["set_not_current"]


def test_an_unknown_version_answers_404(reviewed: Desk) -> None:
    answer = reviewed.send("PUT", "selection",
                           {"expected_revision": 0, "visual_version_id": str(uuid4())})
    assert answer.status_code == 404


def test_a_selection_loaded_before_another_change_is_stale(reviewed: Desk) -> None:
    reviewed.select()
    answer = reviewed.select(VISUAL + 1, None, revision=0)
    assert (answer.status_code, answer.json()["code"]) == (409, "stale_revision")
    assert answer.json()["current_revision"] == 1


def test_a_selection_names_at_least_one_side(reviewed: Desk) -> None:
    answer = reviewed.send("PUT", "selection", {"expected_revision": 0})
    assert (answer.status_code, answer.json()["code"]) == (422, "invalid_request")


def test_nothing_is_selected_while_a_set_is_generating(reviewed: Desk) -> None:
    reviewed.send("POST", "generations", {"expected_revision": 1, "target_visuals": 3})
    answer = reviewed.select(revision=0)
    assert (answer.status_code, answer.json()["code"]) == (409, "generation_in_progress")


def test_a_viewer_reads_the_selection_and_cannot_change_it(reviewed: Desk) -> None:
    viewer = Desk(MemberRole.VIEWER, shared=reviewed)
    assert viewer.client.get(f"{BASE}/selection").status_code == 200
    assert viewer.client.get(f"{BASE}/reviews").status_code == 200
    assert viewer.select(revision=0).status_code == 403
    assert viewer.send("POST", "reviews", {"version_id": viewer.shown(TEXT)}).status_code == 403
    assert viewer.recommend(VISUAL, "rejected").status_code == 403
    assert reviewed.selection()["revision"] == 0


# G2 ------------------------------------------------------------------------------------------


def test_approving_the_reviewed_selection_moves_the_campaign_on(reviewed: Desk) -> None:
    reviewed.select()
    seen = reviewed.selection()
    answer = reviewed.decide()
    assert answer.status_code == 202, answer.json()
    body = answer.json()
    assert body["job_id"] is None and body["stage"] == STAGE_APPROVED
    approval = body["approval"]
    assert (approval["gate"], approval["target_id"], approval["target_version"]) == (
        "g2", seen["id"], seen["revision"])
    assert approval["fingerprint"] == seen["fingerprint"] and approval["standing"] is True
    after = reviewed.selection()
    assert after["approved"] is True and after["ready_for_approval"] is False
    assert after["stage"] == STAGE_APPROVED and after["decisions"] == [approval]


def test_content_is_approved_once(approved: Desk) -> None:
    again = approved.decide()
    assert (again.status_code, again.json()["code"]) == (409, "already_approved")
    assert len(approved.selections.approvals) == 1


def test_a_replayed_decision_stores_one_approval(reviewed: Desk) -> None:
    reviewed.select()
    first = reviewed.decide(key="g2-once")
    replay = reviewed.decide(key="g2-once", fingerprint=first.json()["approval"]["fingerprint"])
    assert replay.json() == first.json()
    assert len(reviewed.selections.approvals) == 1


@pytest.mark.parametrize(("prepare", "reasons"), [
    (lambda d: None, ["no_visual", "no_copy"]),
    (lambda d: d.select(text=None), ["no_copy"]),
], ids=["nothing", "one-side"])
def test_an_incomplete_selection_cannot_be_decided(reviewed: Desk, prepare: Any,
                                                   reasons: list[str]) -> None:
    prepare(reviewed)
    for decision in ("approved", "rejected"):
        answer = reviewed.decide(decision)
        assert (answer.status_code, answer.json()["code"]) == (409, "selection_invalid")
        assert answer.json()["reasons"] == reasons
    assert reviewed.sets.state.stage == STAGE_REVIEW


def test_unreviewed_content_cannot_be_approved(desk: Desk) -> None:
    desk.select()
    answer = desk.decide()
    assert (answer.status_code, answer.json()["code"]) == (409, "selection_invalid")
    assert answer.json()["reasons"] == ["visual_review_pending", "copy_review_pending"]


def test_content_whose_review_failed_cannot_be_approved(desk: Desk) -> None:
    desk.select()
    for row in list(desk.reviews.rows):
        desk.reviews.fail(row.id)
    assert desk.decide().json()["reasons"] == ["visual_review_failed", "copy_review_failed"]


def test_content_being_worked_on_cannot_be_approved(reviewed: Desk) -> None:
    reviewed.select()
    assert reviewed.recommend(TEXT, "accepted").status_code == 202
    answer = reviewed.decide()
    assert answer.json()["reasons"] == ["copy_in_progress"]


def test_an_approval_names_what_the_member_saw(reviewed: Desk) -> None:
    reviewed.select()
    seen = reviewed.selection()
    reviewed.edit_text()
    reviewed.reviews.review_shown()
    answer = reviewed.send("POST", "decisions", {
        "gate": "g2", "target_version": seen["revision"],
        "fingerprint": seen["fingerprint"], "decision": "approved"})
    assert (answer.status_code, answer.json()["code"]) == (409, "stale_approval")
    now = reviewed.selection()
    assert answer.json()["current_revision"] == now["revision"] == seen["revision"] + 1
    assert answer.json()["current_fingerprint"] == now["fingerprint"] != seen["fingerprint"]
    assert not reviewed.selections.approvals


def test_a_rejection_keeps_the_campaign_in_review(reviewed: Desk) -> None:
    reviewed.select()
    answer = reviewed.decide("rejected", feedback="The headline is too long.")
    assert answer.status_code == 202, answer.json()
    assert answer.json()["stage"] == STAGE_REVIEW
    seen = reviewed.selection()
    assert seen["approved"] is False and seen["ready_for_approval"] is True
    assert seen["decisions"][0]["feedback"] == "The headline is too long."
    assert reviewed.decide().status_code == 202


def test_a_viewer_cannot_decide(reviewed: Desk) -> None:
    reviewed.select()
    assert Desk(MemberRole.VIEWER, shared=reviewed).decide().status_code == 403
    assert not reviewed.selections.approvals


def test_a_decision_on_another_campaign_answers_404(reviewed: Desk) -> None:
    answer = reviewed.client.post(
        f"/v1/campaigns/{uuid4()}/decisions", headers={"Idempotency-Key": "g2-elsewhere"},
        json={"gate": "g2", "target_version": 1, "fingerprint": "0" * 64,
              "decision": "approved"})
    assert answer.status_code == 404


# What withdraws G2 ---------------------------------------------------------------------------


def test_an_edit_to_a_selected_item_withdraws_the_approval(approved: Desk) -> None:
    before = approved.selection()
    approved.edit_text()
    after = approved.selection()
    assert after["copy_text"]["version_id"] == approved.shown(TEXT)
    assert after["revision"] == before["revision"] + 1
    assert after["approved"] is False and after["stage"] == STAGE_REVIEW
    assert after["blockers"] == ["copy_review_missing"]
    assert after["decisions"][0]["standing"] is False
    assert approved.selections.withdrawn == ["item_changed"]


def test_an_edit_to_an_unselected_item_leaves_the_approval(approved: Desk) -> None:
    item = approved.items()[TEXT + 1]
    started = approved.send(
        "POST", f"generations/{approved.set_id}/items/{item['id']}/edit",
        {"expected_version": 1, "headline": "Another line"})
    approved.studio.finish(UUID(started.json()["job_id"]))
    assert approved.selection()["approved"] is True


def test_a_failed_action_on_a_selected_item_leaves_the_approval(approved: Desk) -> None:
    answer = approved.recommend(VISUAL, "accepted")
    approved.studio.fail(UUID(answer.json()["action"]["job_id"]), "not_changed")
    seen = approved.selection()
    assert seen["approved"] is True and seen["stage"] == STAGE_APPROVED


def test_selecting_another_version_withdraws_the_approval_and_says_so(
        approved: Desk) -> None:
    answer = approved.select(VISUAL + 1, None)
    assert answer.status_code == 200, answer.json()
    assert answer.json()["approval_withdrawn"] is True
    assert answer.json()["approved"] is False and answer.json()["stage"] == STAGE_REVIEW


def test_selecting_the_same_pair_again_leaves_the_approval(approved: Desk) -> None:
    before = approved.selection()
    answer = approved.select()
    assert answer.json()["approval_withdrawn"] is False
    assert approved.selection() == before


def test_a_stale_set_clears_the_selection_and_the_approval(approved: Desk) -> None:
    approved.sets.state = replace(approved.sets.state, brand_version=2)
    seen = approved.selection()
    assert seen["visual"]["version_id"] is None and seen["copy_text"]["version_id"] is None
    assert seen["approved"] is False and seen["blockers"] == ["no_visual", "no_copy"]
    assert approved.selections.withdrawn == ["set_stale"]


# Refusals ------------------------------------------------------------------------------------


def test_every_selection_refusal_has_an_answer() -> None:
    assert set(SELECTION_REFUSALS) == set(get_args(SelectionRefusal))
    assert all(400 <= status < 500 and message
               for status, message in SELECTION_REFUSALS.values())


# The website link (FR-055, FR-077, D64) --------------------------------------------------------

LINK = "https://shop.example.com/lawn"


def test_the_website_link_is_saved_with_the_ad_and_shown(reviewed: Desk) -> None:
    assert reviewed.selection()["destination_url"] is None
    body = reviewed.select(link=" shop.example.com/lawn ").json()
    assert (body["destination_url"], body["revision"]) == (LINK, 1)
    assert reviewed.selection()["destination_url"] == LINK
    # A side or a link that is left out keeps what it has.
    assert reviewed.select(VISUAL + 1, None).json()["destination_url"] == LINK


def test_the_link_can_be_saved_alone_and_a_new_one_withdraws_the_approval(
        reviewed: Desk) -> None:
    reviewed.select(link=LINK)
    first = reviewed.selection()["fingerprint"]
    assert reviewed.decide().status_code == 202
    same = reviewed.select(None, None, link=LINK).json()
    assert (same["approved"], same["approval_withdrawn"]) == (True, False)
    other = reviewed.select(None, None, link=LINK + "-new").json()
    assert (other["approved"], other["approval_withdrawn"]) == (False, True)
    assert other["fingerprint"] not in (None, first)


def test_a_link_that_is_not_a_web_page_is_refused_and_changes_nothing(reviewed: Desk) -> None:
    answer = reviewed.select(link="javascript:alert(1)")
    assert (answer.status_code, answer.json()["code"]) == (422, "invalid_link")
    assert "destination_url" in answer.json()["field_errors"]
    assert reviewed.selection()["revision"] == 0
