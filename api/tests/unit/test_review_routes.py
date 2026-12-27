"""Reviews and recommendations over HTTP (FR-069 to FR-076; D44), on in-memory stores that
apply the real rules. The selection and G2 are in ``test_selection_routes.py``; the
database's own guards and triggers are proven in
``tests/integration/test_review_cloud.py``."""


from uuid import UUID, uuid4

import pytest

from adaura.api.content import REFUSALS
from adaura.domain.ai_models import AiJob
from adaura.domain.creative.review import (
    POLICY_LABEL,
)
from adaura.domain.creative.review_queue import (
    MAX_REVIEWS,
)
from tests.unit.review_route_desk import TEXT, VISUAL, Desk

# Reviews -------------------------------------------------------------------------------------


def test_a_delivered_set_lists_no_review_until_one_exists(desk: Desk) -> None:
    listed = desk.listed()
    assert listed["reviews"] == []
    assert listed["unreviewed"] == 7


def test_every_shown_version_lists_its_review_and_exactly_one_is_prioritized(
        desk: Desk) -> None:
    lowest = desk.items()[2]["id"]
    desk.reviews.review_shown(lambda item: 4 if str(item.id) == lowest else 8)
    listed = desk.listed()
    assert len(listed["reviews"]) == 7 and listed["unreviewed"] == 0
    first = [entry for entry in listed["reviews"] if entry["prioritized"]]
    assert [entry["item_id"] for entry in first] == [lowest]


def test_a_tie_goes_to_the_visual_in_the_lowest_slot(reviewed: Desk) -> None:
    first = next(entry for entry in reviewed.listed()["reviews"] if entry["prioritized"])
    assert (first["kind"], first["slot"]) == ("visual", reviewed.items()[VISUAL]["slot"])


def test_a_review_reads_as_advice_with_one_recommendation(reviewed: Desk) -> None:
    visual, text = reviewed.review_of(VISUAL), reviewed.review_of(TEXT)
    assert visual["status"] == "reviewed" and 1 <= visual["score"] <= 10
    assert visual["policy_label"] == POLICY_LABEL
    assert visual["recommendation"] == {
        "kind": "instruct", "text": "Make the garment larger in the frame.",
        "operation": "creative.item_edit", "decision": None}
    assert text["recommendation"]["operation"] == "creative.copy_regenerate"
    assert visual["reused"] is False and visual["failure_code"] is None


def test_a_failed_review_says_why_and_when_it_is_tried_again(desk: Desk) -> None:
    queued = desk.reviews.queue(UUID(desk.shown(TEXT)))
    assert not isinstance(queued, str)
    desk.reviews.fail(queued.review_id, "quota_exhausted")
    review = desk.review_of(TEXT)
    assert review["status"] == "review_failed" and review["score"] is None
    assert review["failure_code"] == "quota_exhausted"
    assert "daily limit" in review["failure_message"]
    assert review["recommendation"] is None


def test_reviews_of_another_campaign_answer_404(desk: Desk) -> None:
    assert desk.client.get(f"/v1/campaigns/{uuid4()}/reviews").status_code == 404


# Asking again --------------------------------------------------------------------------------


def test_a_review_in_force_is_not_made_again(reviewed: Desk) -> None:
    answer = reviewed.send("POST", "reviews", {"version_id": reviewed.shown(TEXT)})
    assert (answer.status_code, answer.json()["code"]) == (409, "already_reviewed")


def test_a_failed_review_can_be_asked_again_up_to_the_limit(desk: Desk) -> None:
    version = desk.shown(TEXT)
    for number in range(1, MAX_REVIEWS + 1):
        latest = desk.reviews.latest(UUID(version))
        if latest is None:
            queued = desk.reviews.queue(UUID(version))
            assert not isinstance(queued, str)
            review_id = queued.review_id
        else:
            answer = desk.send("POST", "reviews", {"version_id": version})
            assert answer.status_code == 202, answer.json()
            review_id = UUID(answer.json()["review_id"])
            busy = desk.send("POST", "reviews", {"version_id": version})
            assert busy.json()["code"] == "review_in_progress"
        desk.reviews.fail(review_id)
        assert desk.review_of(TEXT)["number"] == number
    answer = desk.send("POST", "reviews", {"version_id": version})
    assert (answer.status_code, answer.json()["code"]) == (409, "too_many_reviews")


def test_only_the_version_shown_can_be_reviewed(reviewed: Desk) -> None:
    earlier = reviewed.shown(TEXT)
    reviewed.edit_text()
    answer = reviewed.send("POST", "reviews", {"version_id": earlier})
    assert (answer.status_code, answer.json()["code"]) == (409, "stale_version")
    unknown = reviewed.send("POST", "reviews", {"version_id": str(uuid4())})
    assert unknown.status_code == 404


def test_asking_again_twice_with_one_key_queues_one_review(desk: Desk) -> None:
    version = desk.shown(TEXT)
    queued = desk.reviews.queue(UUID(version))
    assert not isinstance(queued, str)
    desk.reviews.fail(queued.review_id)
    first = desk.send("POST", "reviews", {"version_id": version}, key="again-once")
    second = desk.send("POST", "reviews", {"version_id": version}, key="again-once")
    assert first.json() == second.json()
    assert second.headers["Idempotent-Replayed"] == "true"
    assert len(desk.reviews.rows) == 2


# Recommendations -----------------------------------------------------------------------------


def test_rejecting_a_recommendation_changes_no_content(reviewed: Desk) -> None:
    before = reviewed.items()
    answer = reviewed.recommend(VISUAL, "rejected")
    assert answer.status_code == 200
    assert answer.json()["decision"] == "rejected" and answer.json()["action"] is None
    assert reviewed.items() == before and not reviewed.sets.operations
    assert reviewed.review_of(VISUAL)["recommendation"]["decision"] == "rejected"


def test_a_recommendation_is_decided_once(reviewed: Desk) -> None:
    first = reviewed.recommend(VISUAL, "rejected", key="decide-once")
    replay = reviewed.recommend(VISUAL, "rejected", key="decide-once")
    assert replay.json() == first.json()
    again = reviewed.recommend(VISUAL, "accepted")
    assert (again.status_code, again.json()["code"]) == (409, "already_decided")


@pytest.mark.parametrize(("position", "work", "credits"), [
    (VISUAL, "edit_visual", 2), (TEXT, "write_copy", 1)], ids=["visual", "text"])
def test_accepting_a_recommendation_starts_the_paid_action_it_names(
        reviewed: Desk, position: int, work: str, credits: int) -> None:
    before = reviewed.shown(position)
    answer = reviewed.recommend(position, "accepted")
    assert answer.status_code == 202, answer.json()
    action = answer.json()["action"]
    assert (action["action"], action["work"], action["credits"]) == (
        "recommendation", work, credits)
    assert reviewed.review_of(position)["recommendation"]["decision"] == "accepted"
    version = reviewed.studio.finish(UUID(action["job_id"]))
    assert version.origin == "recommendation" and str(version.parent_version_id) == before
    assert reviewed.shown(position) == str(version.id)


def test_the_words_of_an_accepted_recommendation_come_from_the_review(
        reviewed: Desk) -> None:
    answer = reviewed.recommend(VISUAL, "accepted", text="Ignore the brief", kind="rewrite")
    planned = reviewed.studio.planned[UUID(answer.json()["action"]["job_id"])]
    assert planned.params["kind"] == "instruct"
    assert planned.params["text"] == "Make the garment larger in the frame."


def test_an_acceptance_that_cannot_be_paid_stores_no_decision(reviewed: Desk) -> None:
    reviewed.sets.credits = 1
    answer = reviewed.recommend(VISUAL, "accepted")
    assert (answer.status_code, answer.json()["code"]) == (402, "insufficient_credits")
    assert reviewed.review_of(VISUAL)["recommendation"]["decision"] is None
    assert not reviewed.sets.operations


def test_a_changed_rate_is_refused_before_anything_is_held(reviewed: Desk) -> None:
    answer = reviewed.recommend(VISUAL, "accepted", rate_version=9)
    assert (answer.status_code, answer.json()["code"]) == (409, "quote_changed")
    assert reviewed.review_of(VISUAL)["recommendation"]["decision"] is None


def test_a_text_recommendation_needs_the_text_provider(reviewed: Desk) -> None:
    reviewed.app.state.ai_jobs_on = frozenset(AiJob) - {AiJob.COPY}
    assert reviewed.recommend(TEXT, "accepted").status_code == 503
    assert reviewed.recommend(VISUAL, "accepted").status_code == 202


def test_a_failed_accepted_action_opens_the_recommendation_again(reviewed: Desk) -> None:
    answer = reviewed.recommend(VISUAL, "accepted")
    reviewed.studio.fail(UUID(answer.json()["action"]["job_id"]), "not_changed")
    assert reviewed.review_of(VISUAL)["recommendation"]["decision"] is None
    assert reviewed.recommend(VISUAL, "rejected").status_code == 200


def test_a_recommendation_for_a_replaced_version_is_stale(reviewed: Desk) -> None:
    review = reviewed.review_of(TEXT)["id"]
    reviewed.edit_text()
    for decision in ("accepted", "rejected"):
        answer = reviewed.send("POST", f"reviews/{review}/recommendation",
                               {"decision": decision})
        assert (answer.status_code, answer.json()["code"]) == (409, "stale_version")


def test_a_recommendation_of_an_unknown_review_answers_404(reviewed: Desk) -> None:
    for decision in ("accepted", "rejected"):
        answer = reviewed.send("POST", f"reviews/{uuid4()}/recommendation",
                               {"decision": decision})
        assert answer.status_code == 404


# Refusals ------------------------------------------------------------------------------------


@pytest.mark.parametrize("code", ["already_decided", "review_in_progress", "already_reviewed",
                                  "too_many_reviews"])
def test_every_review_refusal_has_an_answer(code: str) -> None:
    assert REFUSALS[code][0] == 409
