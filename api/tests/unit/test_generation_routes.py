"""Quoting, requesting, reading and retrying a generation set, and adding an overlay, on an
in-memory store that applies the domain rules."""

from dataclasses import replace
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from test_idempotency import FakeKeys

from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import install_error_handlers
from adaura.api.routes.generations import router
from adaura.domain.billing.spend_guard import Spend
from adaura.domain.creative.generation import STAGE_GENERATING, STAGE_INPUT, STAGE_REVIEW
from adaura.domain.identity.roles import MemberRole
from tests.unit.creative_fakes import CAPS
from tests.unit.generation_fakes import FakeGenerations

BUSINESS = uuid4()
CAMPAIGN = uuid4()
BASE = f"/v1/campaigns/{CAMPAIGN}/generations"
TOKEN = "creative.visual@1+creative.copy_set@1"


def build(role: MemberRole = MemberRole.EDITOR, store: FakeGenerations | None = None, *,
          image_on: bool = True, text_on: bool = True) -> tuple[TestClient, FakeGenerations]:
    generations = store or FakeGenerations(CAMPAIGN)
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(router)
    app.state.generations = generations
    app.state.idempotency = FakeKeys()
    app.state.ai_caps = CAPS
    app.state.image_generation_on = image_on
    app.state.text_generation_on = text_on
    actor = Member(uuid4(), BUSINESS, uuid4(), role, "user_actor", "org_A")
    app.dependency_overrides[current_member] = lambda: actor
    return TestClient(app), generations


def key(name: str) -> dict[str, str]:
    return {"Idempotency-Key": f"generation-{name}"}


def ask(client: TestClient, name: str = "ask", **body: Any) -> Any:
    return client.post(BASE, json={"expected_revision": 1, **body}, headers=key(name))


def retry(client: TestClient, set_id: Any, revision: int, name: str = "retry",
          **body: Any) -> Any:
    return client.post(f"{BASE}/{set_id}/retry-missing",
                       json={"expected_revision": revision, **body}, headers=key(name))


def overlay(client: TestClient, set_id: Any, item_id: Any, name: str = "overlay",
            **body: Any) -> Any:
    return client.post(f"{BASE}/{set_id}/items/{item_id}/overlays",
                       json={"expected_version": 1, **body}, headers=key(name))


def delivered(visuals: int = 4, texts: int = 3, target: int = 4,
              **options: Any) -> tuple[TestClient, FakeGenerations, UUID]:
    client, store = build()
    set_id = UUID(ask(client, "first", target_visuals=target).json()["set"]["id"])
    store.deliver(set_id, visuals, texts, **options)
    return client, store, set_id


# Quote -----------------------------------------------------------------------------------


def test_the_quote_prices_each_visual_and_the_included_copy() -> None:
    client, store = build()
    quote = client.get(f"{BASE}/quote").json()
    assert quote == {
        "target_visuals": 4,
        "lines": [{"operation": "creative.visual", "units": 4, "unit_credits": 2,
                   "credits": 8, "rate_version": 1},
                  {"operation": "creative.copy_set", "units": 1, "unit_credits": 0,
                   "credits": 0, "rate_version": 1}],
        "credits": 8, "available": 20, "affordable": True, "max_affordable_target": 5,
        "quote_token": TOKEN}
    assert client.get(f"{BASE}/quote", params={"target_visuals": 5}).json()["credits"] == 10
    assert store.credits == 20 and store.sets == {}  # a quote holds nothing


def test_the_quote_offers_a_smaller_set_when_credits_are_short() -> None:
    client, store = build()
    store.credits = 7
    quote = client.get(f"{BASE}/quote", params={"target_visuals": 5}).json()
    assert (quote["affordable"], quote["max_affordable_target"]) == (False, 3)
    store.credits = 5
    assert client.get(f"{BASE}/quote").json()["max_affordable_target"] == 0


@pytest.mark.parametrize("target", [2, 6])
def test_the_quote_refuses_a_size_outside_three_to_five(target: int) -> None:
    client, _ = build()
    assert client.get(f"{BASE}/quote", params={"target_visuals": target}).status_code == 422


# Request ---------------------------------------------------------------------------------


def test_requesting_a_set_holds_a_credit_per_visual_and_starts_one_job() -> None:
    client, store = build()
    response = ask(client, "first", tones=["warm", "bold"], scene=" A rooftop  at dusk ",
                   quote_token=TOKEN)
    assert response.status_code == 202
    body = response.json()
    made = body["set"]
    assert made["status"] == "running" and body["job_id"] == made["job_id"]
    assert (made["target_visuals"], made["visuals_ready"], made["copy_ready"]) == (4, 0, 0)
    assert made["tones"] == ["warm", "bold"] and made["scene"] == "A rooftop at dusk"
    assert made["current"] is True and made["can_edit"] is True
    assert [(i["kind"], i["slot"], i["treatment"], i["status"]) for i in made["items"]] == [
        ("visual", 1, "studio", "pending"), ("visual", 2, "lifestyle", "pending"),
        ("visual", 3, "promotional", "pending"), ("visual", 4, "lifestyle", "pending"),
        ("copy", 1, None, "pending"), ("copy", 2, None, "pending"), ("copy", 3, None, "pending")]
    assert made["missing_visual_slots"] == [] and made["retry_quote"] is None
    assert store.credits == 12 and len(store.held[UUID(body["job_id"])]) == 4
    assert store.state.stage == STAGE_GENERATING

    replay = ask(client, "first", tones=["warm", "bold"], scene=" A rooftop  at dusk ",
                 quote_token=TOKEN)
    assert replay.json() == body and replay.headers["Idempotent-Replayed"] == "true"
    second = ask(client, "second")
    assert second.status_code == 409 and second.json()["code"] == "generation_in_progress"
    assert store.credits == 12 and len(store.sets) == 1


@pytest.mark.parametrize("target", [3, 5])
def test_three_and_five_visuals(target: int) -> None:
    client, store = build()
    made = ask(client, target_visuals=target).json()["set"]
    assert sum(1 for i in made["items"] if i["kind"] == "visual") == target
    assert sum(1 for i in made["items"] if i["kind"] == "copy") == 3
    assert store.credits == 20 - 2 * target


@pytest.mark.parametrize(("body", "fields"), [
    ({"target_visuals": 2}, ["target_visuals"]),
    ({"target_visuals": 6}, ["target_visuals"]),
    ({"tones": ["warm", "bold", "festive"]}, ["tones"]),
    ({"tones": ["sarcastic"]}, ["tones"]),
    ({"scene": "see https://example.com"}, ["scene"]),
    ({"scene": "x" * 201}, ["scene"]),
])
def test_a_bad_request_names_its_fields_and_holds_nothing(body: dict[str, Any],
                                                          fields: list[str]) -> None:
    client, store = build()
    refused = ask(client, **body)
    assert refused.status_code == 422 and refused.json()["code"] == "invalid_request"
    assert refused.json()["fields"] == fields and store.credits == 20 and store.sets == {}


@pytest.mark.parametrize(("change", "code"), [
    ({"editable": False}, "content_locked"),
    ({"plan_version_id": None}, "plan_not_approved"),
    ({"stage": "plan_review"}, "plan_not_approved"),
    ({"images": (), "primary_image": None}, "inputs_missing"),
    ({"mode": "on_model"}, "fitting_required"),
])
def test_a_campaign_that_is_not_ready_is_refused(change: dict[str, Any], code: str) -> None:
    client, store = build()
    store.state = replace(store.state, **change)
    refused = ask(client)
    assert refused.status_code == 409 and refused.json()["code"] == code
    assert store.credits == 20 and store.sets == {}


def test_an_on_model_campaign_with_an_accepted_fitting_may_generate() -> None:
    client, store = build()
    store.state = replace(store.state, mode="on_model", fitting_id=uuid4())
    assert ask(client).status_code == 202


def test_a_stale_revision_is_refused() -> None:
    client, store = build()
    refused = client.post(BASE, json={"expected_revision": 4}, headers=key("stale"))
    assert refused.status_code == 409 and refused.json()["code"] == "stale_revision"
    assert client.post(BASE, json={}, headers=key("none")).status_code == 422
    assert store.sets == {}


def test_short_credits_say_what_would_fit_and_hold_nothing() -> None:
    client, store = build()
    store.credits = 7
    short = ask(client, target_visuals=4)
    assert short.status_code == 402
    body = short.json()
    assert body["code"] == "insufficient_credits"
    assert (body["required"], body["available"], body["max_affordable_target"]) == (8, 7, 3)
    assert store.credits == 7 and store.sets == {} and store.state.stage == STAGE_INPUT
    assert ask(client, "smaller", target_visuals=3).status_code == 202  # never shrunk silently


def test_a_changed_rate_is_refused_with_the_new_quote() -> None:
    client, store = build()
    store.rates["creative.visual"] = (2, 3)
    changed = ask(client, quote_token=TOKEN)
    assert changed.status_code == 409 and changed.json()["code"] == "quote_changed"
    quote = changed.json()["quote"]
    assert quote["credits"] == 12 and quote["quote_token"].startswith("creative.visual@2+")
    assert store.sets == {} and store.credits == 20
    assert ask(client, "new", quote_token=quote["quote_token"]).status_code == 202
    assert store.credits == 8


def test_the_caps_and_the_provider_switch_come_before_any_hold() -> None:
    client, store = build()
    store.spend = Spend(0, 5_000_000, 0)
    capped = ask(client, "cap")
    assert capped.status_code == 429 and capped.json()["code"] == "ai_budget_reached"
    assert int(capped.headers["Retry-After"]) > 0
    store.spend = Spend(0, 0, 50_000_000)
    paused = ask(client, "paused")
    assert paused.status_code == 503 and paused.json()["code"] == "ai_paused"
    assert store.credits == 20 and store.sets == {}


@pytest.mark.parametrize("switches", [{"image_on": False}, {"text_on": False}])
def test_a_set_needs_both_the_image_and_the_text_provider(switches: dict[str, bool]) -> None:
    client, store = build(**switches)
    off = ask(client)
    assert off.status_code == 503 and off.json()["code"] == "generation_unavailable"
    assert store.credits == 20 and store.sets == {}


# Reading ---------------------------------------------------------------------------------


def test_a_complete_set_shows_every_version_and_its_format_check() -> None:
    client, store, set_id = delivered()
    listed = client.get(BASE).json()
    assert listed["campaign_id"] == str(CAMPAIGN)
    [summary] = listed["sets"]
    assert (summary["status"], summary["visuals_ready"], summary["copy_ready"]) == (
        "complete", 4, 3)
    detail = client.get(f"{BASE}/{set_id}").json()
    assert detail["missing_visual_slots"] == [] and detail["missing_copy"] is False
    assert detail["retry_quote"] is None and detail["can_edit"] is True
    picture = detail["items"][0]["version"]
    assert (picture["number"], picture["origin"], picture["aspect"]) == (1, "repaired", "4:5")
    assert (picture["width"], picture["height"]) == (1080, 1350) and picture["asset_id"]
    assert picture["copy_text"] is None and picture["overlays"] == []
    assert picture["format_check"] == {
        "profile": "facebook_feed.v1", "outcome": "repaired",
        "findings": [{"field": "image", "code": "dimensions"}]}
    text = detail["items"][4]["version"]
    assert text["asset_id"] is None and text["copy_text"]["cta"] == "SHOP_NOW"
    assert text["copy_text"]["hashtags"] == ["#lawn"]
    assert text["format_check"]["outcome"] == "passed"
    assert store.credits == 12 and store.state.stage == STAGE_REVIEW


def test_a_partial_set_says_what_is_missing_and_what_a_retry_costs() -> None:
    client, store, set_id = delivered(visuals=2, texts=3, blocked=1)
    detail = client.get(f"{BASE}/{set_id}").json()
    assert (detail["status"], detail["visuals_ready"]) == ("partial", 2)
    assert detail["missing_visual_slots"] == [3, 4] and detail["missing_copy"] is False
    assert [(i["status"], i["failure_code"]) for i in detail["items"][2:4]] == [
        ("blocked", "format_blocked"), ("failed", "not_distinct")]
    assert detail["items"][2]["failure_message"] == (
        "The result could not be brought to a Facebook Feed size.")
    assert detail["items"][3]["version"] is None
    assert detail["retry_quote"]["credits"] == 4
    assert detail["retry_quote"]["quote_token"] == "creative.visual@1"
    assert store.credits == 16  # two delivered visuals were charged, two holds came back
    assert store.state.stage == STAGE_REVIEW  # two visuals and a text can be reviewed


def test_a_failed_set_charges_nothing_and_says_why() -> None:
    client, store, set_id = delivered(visuals=0, texts=3)
    detail = client.get(f"{BASE}/{set_id}").json()
    assert (detail["status"], detail["failure_code"]) == ("failed", "not_distinct")
    assert detail["failure_message"] == "The result was too close to another image."
    assert detail["copy_ready"] == 3  # delivered text is kept, free
    assert store.credits == 20 and store.state.stage == STAGE_INPUT


def test_a_set_made_from_older_inputs_is_not_current() -> None:
    client, store, set_id = delivered()
    store.state = replace(store.state, images=(uuid4(),))
    detail = client.get(f"{BASE}/{set_id}").json()
    assert detail["current"] is False and detail["can_edit"] is False
    assert client.get(BASE).json()["sets"][0]["current"] is False


# Retry missing ---------------------------------------------------------------------------


def test_retrying_holds_credits_for_the_missing_slots_only() -> None:
    client, store, set_id = delivered(visuals=2, texts=1)
    before = client.get(f"{BASE}/{set_id}").json()
    assert before["missing_visual_slots"] == [3, 4] and before["missing_copy"] is True
    token = before["retry_quote"]["quote_token"]
    assert token == TOKEN and before["retry_quote"]["credits"] == 4
    response = retry(client, set_id, before["revision"], quote_token=token)
    assert response.status_code == 202
    body = response.json()
    assert body["set"]["status"] == "running" and body["job_id"] != before["job_id"]
    assert [i["status"] for i in body["set"]["items"]] == [
        "ready", "ready", "pending", "pending", "ready", "pending", "pending"]
    assert store.credits == 12 and len(store.held[UUID(body["job_id"])]) == 2
    again = retry(client, set_id, body["set"]["revision"], "again")
    assert again.status_code == 409 and again.json()["code"] == "generation_in_progress"

    store.deliver(set_id, 2, 2)
    after = client.get(f"{BASE}/{set_id}").json()
    assert (after["status"], after["visuals_ready"], after["copy_ready"]) == ("complete", 4, 3)
    # A recovered set costs what a first-time success would have: 4 visuals at 2.
    assert store.credits == 12


def test_retrying_is_refused_when_nothing_is_missing_or_the_set_is_old() -> None:
    client, store, set_id = delivered()
    full = retry(client, set_id, 2)
    assert full.status_code == 409 and full.json()["code"] == "nothing_missing"

    client, store, set_id = delivered(visuals=2)
    stale = retry(client, set_id, 1, "stale")
    assert stale.status_code == 409 and stale.json()["code"] == "stale_revision"
    store.state = replace(store.state, images=(uuid4(),))
    old = retry(client, set_id, 2, "old")
    assert old.status_code == 409 and old.json()["code"] == "set_stale"
    store.state = replace(store.state, editable=False)
    locked = retry(client, set_id, 2, "locked")
    assert locked.status_code == 409 and locked.json()["code"] == "content_locked"
    assert retry(client, uuid4(), 1, "unknown").status_code == 404
    assert store.credits == 16


def test_a_retry_meets_the_same_paid_checks() -> None:
    client, store, set_id = delivered(visuals=2)
    store.credits = 3
    short = retry(client, set_id, 2, "short")
    assert short.status_code == 402 and short.json()["required"] == 4
    assert short.json()["max_affordable_target"] == 1
    store.credits = 16
    store.rates["creative.visual"] = (2, 3)
    changed = retry(client, set_id, 2, "rate", quote_token="creative.visual@1")
    assert changed.status_code == 409 and changed.json()["code"] == "quote_changed"
    assert store.sets[set_id].status.value == "partial" and store.credits == 16


# Overlays --------------------------------------------------------------------------------


def test_an_overlay_becomes_a_new_version_of_the_same_visual() -> None:
    client, store, set_id = delivered()
    item = client.get(f"{BASE}/{set_id}").json()["items"][0]
    response = overlay(client, set_id, item["id"], kind="discount", percent=20)
    assert response.status_code == 202
    job_id = UUID(response.json()["job_id"])
    assert store.overlay_jobs[job_id][2].text == "20% OFF" and store.credits == 12  # free
    replay = overlay(client, set_id, item["id"], kind="discount", percent=20)
    assert replay.json() == response.json() and len(store.overlay_jobs) == 1
    store.draw(job_id)
    shown = client.get(f"{BASE}/{set_id}").json()["items"][0]
    assert shown["id"] == item["id"] and shown["revision"] == item["revision"] + 1
    version = shown["version"]
    assert (version["number"], version["origin"]) == (2, "overlay")
    assert version["parent_version_id"] == item["version"]["id"]
    assert version["overlays"] == [{"kind": "discount", "text": "20% OFF"}]
    assert version["overlay_coverage_high"] is False and version["model"] is None
    # The member was looking at version 1; version 2 is now shown.
    late = overlay(client, set_id, item["id"], "late", kind="cta")
    assert late.status_code == 409 and late.json()["code"] == "stale_version"
    assert overlay(client, set_id, item["id"], "next", kind="cta",
                   expected_version=2).status_code == 202


def test_default_and_custom_overlay_wording() -> None:
    client, store, set_id = delivered()
    item_id = client.get(f"{BASE}/{set_id}").json()["items"][1]["id"]
    for name, body, text in [
        ("offer", {"kind": "limited_offer"}, "Limited offer"),
        ("cta", {"kind": "cta"}, "Shop Now"),
        ("own", {"kind": "limited_offer", "text": "  Eid  sale "}, "Eid sale"),
        ("urdu", {"kind": "limited_offer", "text": "صرف اس ہفتے"}, "صرف اس ہفتے"),
    ]:
        job_id = UUID(overlay(client, set_id, item_id, name, **body).json()["job_id"])
        assert store.overlay_jobs[job_id][2].text == text


@pytest.mark.parametrize(("body", "field"), [
    ({"kind": "sticker"}, "kind"),
    ({"kind": "discount"}, "percent"),
    ({"kind": "discount", "percent": 95}, "percent"),
    ({"kind": "cta", "text": "x" * 41}, "text"),
    ({"kind": "cta", "text": "visit www.example.com"}, "text"),
])
def test_a_bad_overlay_names_its_field(body: dict[str, Any], field: str) -> None:
    client, store, set_id = delivered()
    item_id = client.get(f"{BASE}/{set_id}").json()["items"][0]["id"]
    refused = overlay(client, set_id, item_id, **body)
    assert refused.status_code == 422 and refused.json()["code"] == "invalid_overlay"
    assert refused.json()["fields"] == [field] and store.overlay_jobs == {}


def test_overlays_are_for_delivered_visuals_of_a_current_set() -> None:
    client, store, set_id = delivered(visuals=3)
    items = client.get(f"{BASE}/{set_id}").json()["items"]
    text = overlay(client, set_id, items[4]["id"], "text", kind="cta")
    assert text.status_code == 422 and text.json()["code"] == "not_a_visual"
    failed = overlay(client, set_id, items[3]["id"], "failed", kind="cta")
    assert failed.status_code == 409 and failed.json()["code"] == "item_not_ready"
    assert overlay(client, set_id, uuid4(), "unknown", kind="cta").status_code == 404
    assert overlay(client, uuid4(), items[0]["id"], "set", kind="cta").status_code == 404
    store.state = replace(store.state, images=(uuid4(),))
    old = overlay(client, set_id, items[0]["id"], "old", kind="cta")
    assert old.status_code == 409 and old.json()["code"] == "set_stale"
    assert store.overlay_jobs == {}


def test_nothing_is_drawn_while_a_set_is_running() -> None:
    client, store = build()
    made = ask(client).json()["set"]
    running = overlay(client, made["id"], made["items"][0]["id"], kind="cta")
    assert running.status_code == 409 and running.json()["code"] == "generation_in_progress"


# Access ----------------------------------------------------------------------------------


def test_another_campaign_is_a_plain_404() -> None:
    client, _, set_id = delivered()
    other = f"/v1/campaigns/{uuid4()}/generations"
    assert client.get(f"{other}/quote").status_code == 404
    assert client.get(other).status_code == 404
    assert client.get(f"{other}/{set_id}").status_code == 404
    assert client.get(f"{BASE}/{uuid4()}").status_code == 404
    posted = client.post(other, json={"expected_revision": 1}, headers=key("other"))
    assert posted.status_code == 404 and posted.json()["code"] == "not_found"


def test_viewers_can_read_but_not_generate_retry_or_draw() -> None:
    client, store, set_id = delivered(visuals=2)
    viewer, _ = build(MemberRole.VIEWER, store)
    assert viewer.get(f"{BASE}/quote").status_code == 200
    assert viewer.get(BASE).status_code == 200
    detail = viewer.get(f"{BASE}/{set_id}")
    assert detail.status_code == 200 and detail.json()["can_edit"] is False
    item_id = detail.json()["items"][0]["id"]
    for refused in (ask(viewer), retry(viewer, set_id, 2),
                    overlay(viewer, set_id, item_id, kind="cta")):
        assert refused.status_code == 403
    assert store.credits == 16 and store.overlay_jobs == {}


def test_writes_need_an_idempotency_key() -> None:
    client, store = build()
    assert client.post(BASE, json={"expected_revision": 1}).status_code == 400
    assert store.sets == {}


class DatabaseRefusal(psycopg.errors.Error):
    def __init__(self, state: str) -> None:
        self._state = state
        super().__init__(state)

    @property
    def sqlstate(self) -> str:
        return self._state


@pytest.mark.parametrize(("state", "status", "code"), [
    ("AD006", 409, "plan_not_approved"),
    ("AD007", 403, "forbidden"),
    ("23505", 409, "generation_in_progress"),
    ("23514", 409, "fitting_required"),
    ("23503", 409, "fitting_required"),
])
def test_the_databases_own_refusals_read_as_refusals(state: str, status: int,
                                                     code: str) -> None:
    client, store, set_id = delivered(visuals=2)
    store.database_error = DatabaseRefusal(state)
    raced = retry(client, set_id, 2, state)
    assert raced.status_code == status and raced.json()["code"] == code
    fresh, other = build()
    other.database_error = DatabaseRefusal(state)
    assert ask(fresh, state).json()["code"] == code


def test_an_unknown_database_error_is_not_hidden() -> None:
    client, store = build()
    store.database_error = DatabaseRefusal("XX000")
    with pytest.raises(psycopg.errors.Error):
        ask(client, "boom")


def test_the_routes_answer_503_without_their_store_or_caps() -> None:
    client, _ = build()
    client.app.state.ai_caps = None  # type: ignore[attr-defined]
    assert ask(client, "caps").status_code == 503
    client.app.state.generations = None  # type: ignore[attr-defined]
    down = client.get(BASE)
    assert down.status_code == 503 and down.json()["code"] == "generation_unavailable"
