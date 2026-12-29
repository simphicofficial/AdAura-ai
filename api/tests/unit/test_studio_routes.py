"""Actions on one delivered item and the content history (FR-048, FR-049, FR-062 to FR-065,
FR-094; D43), on in-memory stores that apply the real studio rules. One table of actions is
walked by the tests that every action shares."""

from dataclasses import replace
from typing import Any, get_args
from uuid import UUID, uuid4

import psycopg
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from test_idempotency import FakeKeys

from adaura.adapters.quotes import QUOTABLE
from adaura.adapters.tenancy import Member
from adaura.api.content import REFUSALS
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import install_error_handlers
from adaura.api.routes.billing import QuotableOperation
from adaura.api.routes.generations import router as generations_router
from adaura.api.routes.studio import router
from adaura.domain.ai_models import AiJob
from adaura.domain.billing.spend_guard import Spend
from adaura.domain.creative.generation import GenerationRefusal
from adaura.domain.creative.studio import MAX_VERSIONS, PAID_OPERATIONS, Action, Work
from adaura.domain.identity.roles import MemberRole
from tests.unit.creative_fakes import CAPS
from tests.unit.generation_fakes import FakeGenerations
from tests.unit.studio_fakes import FakeStudio

BUSINESS = uuid4()
CAMPAIGN = uuid4()
BASE = f"/v1/campaigns/{CAMPAIGN}/generations"
VISUAL, TEXT = 0, 4  # positions in a delivered set of four visuals and three texts

# One row per action: its route, the kind of item it is for, a body that works, what the
# worker is asked to do and what is held.
ACTIONS: list[tuple[Action, str, int, dict[str, Any], Work, int]] = [
    (Action.REGENERATE, "regenerate", VISUAL, {}, Work.NEW_VISUAL, 2),
    (Action.REGENERATE, "regenerate", TEXT, {"tone": "playful"}, Work.WRITE_COPY, 1),
    (Action.INSTRUCT, "instruct", VISUAL, {"instruction": "Make the background darker"},
     Work.EDIT_VISUAL, 2),
    (Action.CROP, "crop", VISUAL, {"aspect": "1:1"}, Work.CROP, 0),
    (Action.OVERLAY, "overlays", VISUAL, {"kind": "discount", "percent": 20}, Work.OVERLAY, 0),
    (Action.EDIT, "edit", TEXT, {"headline": "Lawn for every day"}, Work.EDIT_COPY, 0),
]
IDS = [f"{action.value}-{work.value}" for action, _, _, _, work, _ in ACTIONS]


class Studio:
    """A delivered set, the two stores behind it, and a client for one member."""

    def __init__(self, role: MemberRole = MemberRole.EDITOR, shared: "Studio | None" = None,
                 *, off: frozenset[AiJob] = frozenset()) -> None:
        self.sets = shared.sets if shared else FakeGenerations(CAMPAIGN)
        self.store = shared.store if shared else FakeStudio(self.sets)
        app = FastAPI()
        install_error_handlers(app)
        app.include_router(generations_router)
        app.include_router(router)
        app.state.generations, app.state.studio = self.sets, self.store
        app.state.idempotency = FakeKeys()
        app.state.ai_caps = CAPS
        app.state.ai_jobs_on = frozenset(AiJob)
        self.member = Member(uuid4(), BUSINESS, uuid4(), role, "user_actor", "org_A")
        app.dependency_overrides[current_member] = lambda: self.member
        self.client = TestClient(app)
        if shared:
            self.set_id = shared.set_id
            return
        made = self.client.post(BASE, json={"expected_revision": 1, "target_visuals": 4},
                                headers={"Idempotency-Key": "studio-first-set"})
        self.set_id = UUID(made.json()["set"]["id"])
        self.sets.deliver(self.set_id, 4, 3)
        # A set needs both providers; what is switched off is switched off after it.
        app.state.ai_jobs_on = frozenset(AiJob) - off

    def items(self) -> list[dict[str, Any]]:
        return list(self.client.get(f"{BASE}/{self.set_id}").json()["items"])

    def item(self, position: int) -> dict[str, Any]:
        return self.items()[position]

    def post(self, route: str, position: int = VISUAL, name: str | None = None, *,
             item_id: Any = None, set_id: Any = None, **body: Any) -> Any:
        target = item_id or self.item(position)["id"]
        return self.client.post(
            f"{BASE}/{set_id or self.set_id}/items/{target}/{route}",
            json={"expected_version": 1, **body},
            headers={"Idempotency-Key": f"studio-{name or route}-{position}"})

    def done(self, response: Any) -> Any:
        """Finish the answered action as its worker would."""
        assert response.status_code == 202, response.json()
        return self.store.finish(UUID(response.json()["job_id"]))

    def history(self, position: int) -> Any:
        return self.client.get(f"{BASE}/{self.set_id}/items/{self.item(position)['id']}/history")


@pytest.fixture
def studio() -> Studio:
    return Studio()


# Every action ----------------------------------------------------------------------------


@pytest.mark.parametrize(("action", "route", "position", "body", "work", "credits"), ACTIONS,
                         ids=IDS)
def test_an_action_is_accepted_as_a_job_and_makes_a_new_version(
        studio: Studio, action: Action, route: str, position: int, body: dict[str, Any],
        work: Work, credits: int) -> None:
    before = studio.item(position)
    assert before["operation"] is None
    response = studio.post(route, position, **body)
    assert response.status_code == 202
    answer = response.json()
    assert (answer["action"], answer["work"]) == (action.value, work.value)
    assert (answer["credits"], answer["dropped"]) == (credits, [])
    assert studio.sets.credits == 12 - credits  # held, not yet charged
    # The item shows the same version until the worker is done, with the action on it.
    waiting = studio.item(position)
    assert waiting["version"]["id"] == before["version"]["id"]
    assert waiting["operation"]["id"] == answer["operation_id"]
    assert (waiting["operation"]["status"], waiting["operation"]["job_id"]) == (
        "running", answer["job_id"])
    # The same request again is the same answer; nothing is asked or held twice.
    assert studio.post(route, position, **body).json() == answer
    assert len(studio.sets.operations) == 1 and studio.sets.credits == 12 - credits

    studio.done(response)
    after = studio.item(position)
    assert after["id"] == before["id"] and after["revision"] == before["revision"] + 1
    assert (after["version"]["number"], after["operation"]["status"]) == (2, "done")
    assert after["version"]["created_by"] == str(studio.member.user_id)
    # Nothing is overwritten: the earlier version is still in the history.
    history = studio.history(position).json()["versions"]
    assert [(e["version"]["number"], e["shown"], e["action"]) for e in history] == [
        (2, True, action.value), (1, False, None)]
    assert history[0]["operation_id"] == answer["operation_id"]


@pytest.mark.parametrize(("action", "route", "position", "body", "work", "credits"), ACTIONS,
                         ids=IDS)
def test_every_action_shares_the_same_refusals(
        studio: Studio, action: Action, route: str, position: int, body: dict[str, Any],
        work: Work, credits: int) -> None:
    def code(name: str, **options: Any) -> tuple[int, str]:
        refused = studio.post(route, position, name, **{**body, **options})
        return refused.status_code, refused.json()["code"]

    assert code("late", expected_version=2) == (409, "stale_version")
    assert code("unknown", item_id=uuid4()) == (404, "not_found")
    assert code("other-set", set_id=uuid4()) == (404, "not_found")
    missing = studio.client.post(f"{BASE}/{studio.set_id}/items/{uuid4()}/{route}",
                                 json={"expected_version": 1, **body})
    assert missing.status_code == 400 and missing.json()["code"] == "idempotency_key_required"
    viewer = Studio(MemberRole.VIEWER, studio)
    assert viewer.post(route, position, **body).status_code == 403

    # One action at a time on an item; another item is free.
    first = studio.post(route, position, "first", **body)
    assert first.status_code == 202
    assert code("second") == (409, "item_in_progress")
    studio.store.fail(UUID(first.json()["job_id"]), "model_unavailable")
    failed = studio.item(position)["operation"]
    assert (failed["status"], failed["failure_code"]) == ("failed", "model_unavailable")
    assert failed["failure_message"] and studio.sets.credits == 12
    assert studio.item(position)["version"]["number"] == 1

    studio.sets.state = replace(studio.sets.state, images=(uuid4(),))
    assert code("stale") == (409, "set_stale")
    studio.sets.state = replace(studio.sets.state, editable=False)
    assert code("locked") == (409, "content_locked")
    assert len(studio.sets.operations) == 1


def test_an_action_needs_the_right_kind_of_item(studio: Studio) -> None:
    for number, (route, position, body, code) in enumerate([
        ("instruct", TEXT, {"instruction": "Make it brighter"}, "not_a_visual"),
        ("crop", TEXT, {"aspect": "1:1"}, "not_a_visual"),
        ("overlays", TEXT, {"kind": "cta"}, "not_a_visual"),
        ("edit", VISUAL, {"headline": "New"}, "not_a_text"),
        # The kind is reported before anything about the body.
        ("instruct", TEXT, {"instruction": "x"}, "not_a_visual"),
    ]):
        refused = studio.post(route, position, f"kind-{number}", **body)
        assert (refused.status_code, refused.json()["code"]) == (422, code)
    assert studio.sets.operations == []


def test_an_empty_slot_and_a_running_set_have_nothing_to_change() -> None:
    made = Studio()
    second = made.client.post(BASE, json={"expected_revision": 1, "target_visuals": 3},
                              headers={"Idempotency-Key": "studio-second-set"}).json()["set"]
    running = made.post("overlays", set_id=second["id"], item_id=second["items"][0]["id"],
                        kind="cta")
    assert (running.status_code, running.json()["code"]) == (409, "generation_in_progress")
    made.sets.deliver(UUID(second["id"]), 2, 3)
    empty = made.post("overlays", name="empty", set_id=second["id"],
                      item_id=second["items"][2]["id"], kind="cta")
    assert (empty.status_code, empty.json()["code"]) == (409, "item_not_ready")


def test_an_item_stops_at_its_version_limit(studio: Studio) -> None:
    item = studio.sets.items[studio.set_id][VISUAL]
    for _ in range(MAX_VERSIONS - 1):
        studio.sets.version(item, uuid4(), asset_id=uuid4(), width=1080, height=1350,
                            aspect="4:5")
    full = studio.post("overlays", kind="cta")
    assert (full.status_code, full.json()["code"]) == (409, "too_many_versions")
    assert str(MAX_VERSIONS) in full.json()["message"]


# Paid actions ----------------------------------------------------------------------------


def test_a_paid_action_is_refused_before_anything_is_held(studio: Studio) -> None:
    def regenerate(name: str, position: int = VISUAL, **body: Any) -> Any:
        return studio.post("regenerate", position, name, **body)

    changed = regenerate("rate", rate_version=7)
    assert changed.status_code == 409 and changed.json()["code"] == "quote_changed"
    assert changed.json()["quote"] == {
        "operation": "creative.item_regenerate", "credits": 2, "rate_version": 1,
        "available": 12, "affordable": True}
    studio.sets.credits = 1
    short = regenerate("short")
    assert short.status_code == 402 and short.json()["code"] == "insufficient_credits"
    assert (short.json()["required"], short.json()["available"]) == (2, 1)
    # A text costs less, and the balance still covers it.
    assert regenerate("text", TEXT).json()["credits"] == 1
    studio.sets.spend = Spend(200, 0, 0)
    capped = regenerate("capped")
    assert capped.status_code == 429 and capped.json()["code"] == "ai_budget_reached"
    assert capped.headers["Retry-After"] and capped.json()["resets_at"]
    studio.sets.spend = Spend(0, 0, 50_000_000)
    paused = regenerate("paused")
    assert paused.status_code == 503 and paused.json()["code"] == "ai_paused"
    assert len(studio.sets.operations) == 1 and studio.sets.credits == 0


def test_each_action_needs_only_the_model_of_its_own_work() -> None:
    no_text = Studio(off=frozenset({AiJob.COPY}))
    refused = no_text.post("regenerate", TEXT)
    assert refused.status_code == 503 and refused.json()["code"] == "generation_unavailable"
    assert no_text.post("regenerate", VISUAL).status_code == 202
    no_image = Studio(off=frozenset({AiJob.VISUAL}))
    assert no_image.post("regenerate", VISUAL).status_code == 503
    assert no_image.post("regenerate", TEXT).status_code == 202
    # A free action calls no model, so it never asks for a provider.
    assert no_image.post("overlays", 1, kind="cta").status_code == 202
    assert [work for work, _ in no_image.store.gates] == [Work.NEW_VISUAL, Work.WRITE_COPY]


@pytest.mark.parametrize(("off", "status"), [(AiJob.VISUAL, 202), (AiJob.EDIT, 503)])
def test_changing_a_picture_by_instruction_has_its_own_model(off: AiJob, status: int) -> None:
    studio = Studio(off=frozenset({off}))
    assert studio.post("instruct", VISUAL, instruction="Brighter light").status_code == status


def test_a_rate_of_zero_holds_nothing(studio: Studio) -> None:
    studio.store.rates["creative.item_regenerate"] = (2, 0)
    studio.sets.credits = 0
    free = studio.post("regenerate", rate_version=2)
    assert free.status_code == 202 and free.json()["credits"] == 0


def test_a_new_picture_says_what_it_drops(studio: Studio) -> None:
    assert studio.item(VISUAL)["will_drop"] == []
    studio.done(studio.post("overlays", kind="discount", percent=20))
    assert studio.item(VISUAL)["will_drop"] == ["overlay"]
    studio.done(studio.post("crop", name="crop", aspect="1:1", expected_version=2))
    shown = studio.item(VISUAL)
    assert shown["will_drop"] == ["overlay", "crop"] and shown["version"]["derivative"] is True
    assert shown["version"]["crop"] == {"aspect": "1:1", "focus_x": 0.5, "focus_y": 0.5}
    # A text has neither, and a free action drops nothing.
    assert studio.item(TEXT)["will_drop"] == []
    again = studio.post("overlays", name="again", kind="cta", expected_version=3)
    assert again.json()["dropped"] == []
    studio.done(again)
    paid = studio.post("regenerate", expected_version=4)
    assert paid.json()["dropped"] == ["overlay", "crop"]
    clean = studio.done(paid)
    assert clean.overlays == () and clean.crop is None
    assert studio.item(VISUAL)["will_drop"] == []


# Each action's own values ----------------------------------------------------------------


@pytest.mark.parametrize("instruction", ["ok", "x" * 301, "see www.example.com", "  "])
def test_a_bad_instruction_is_refused_and_costs_nothing(studio: Studio,
                                                        instruction: str) -> None:
    refused = studio.post("instruct", instruction=instruction)
    assert (refused.status_code, refused.json()["code"]) == (422, "invalid_instruction")
    assert studio.sets.operations == [] and studio.sets.credits == 12


def test_a_tone_is_for_a_text_and_must_be_a_known_one(studio: Studio) -> None:
    for position, tone in [(VISUAL, "playful"), (TEXT, "sarcastic")]:
        refused = studio.post("regenerate", position, tone=tone)
        assert (refused.status_code, refused.json()["code"]) == (422, "invalid_request")
        assert refused.json()["fields"] == ["tone"]
    kept = studio.post("regenerate", TEXT, "kept")
    assert studio.sets.operations[-1].params == {} and kept.status_code == 202


def test_a_rewrite_takes_the_members_words(studio: Studio) -> None:
    refused = studio.post("regenerate", TEXT, "link", guidance="As on https://shop.example.com")
    assert (refused.status_code, refused.json()["fields"]) == (422, ["guidance"])
    taken = studio.post("regenerate", TEXT, "words", guidance="Hand-finished zari")
    assert taken.status_code == 202
    assert studio.sets.operations[-1].params == {"text": "Hand-finished zari"}


def test_a_crop_that_changes_nothing_or_cannot_be_cut_is_refused(studio: Studio) -> None:
    same = studio.post("crop", aspect="4:5")
    assert (same.status_code, same.json()["code"]) == (409, "nothing_to_change")
    shape = studio.post("crop", name="shape", aspect="16:9")
    assert (shape.status_code, shape.json()["code"]) == (422, "invalid_request")
    # A focus outside the picture is moved inside, not refused.
    studio.done(studio.post("crop", name="edge", aspect="1:1", focus_x=4, focus_y=-2))
    crop = studio.item(VISUAL)["version"]["crop"]
    assert (crop["focus_x"], crop["focus_y"]) == (1.0, 0.0)
    # The full picture again removes the crop.
    studio.done(studio.post("crop", name="whole", aspect="4:5", expected_version=2))
    assert studio.item(VISUAL)["version"]["crop"] is None


def test_default_and_custom_overlay_wording(studio: Studio) -> None:
    for position, body, text in [
        (0, {"kind": "limited_offer"}, "Limited offer"),
        (1, {"kind": "cta"}, "Shop Now"),
        (2, {"kind": "limited_offer", "text": "  Eid  sale "}, "Eid sale"),
        (3, {"kind": "limited_offer", "text": "صرف اس ہفتے"}, "صرف اس ہفتے"),
    ]:
        assert studio.post("overlays", position, **body).status_code == 202
        assert studio.sets.operations[-1].params["overlay"]["text"] == text


@pytest.mark.parametrize(("body", "field"), [
    ({"kind": "sticker"}, "kind"),
    ({"kind": "discount"}, "percent"),
    ({"kind": "discount", "percent": 95}, "percent"),
    ({"kind": "cta", "text": "x" * 41}, "text"),
    ({"kind": "cta", "text": "visit www.example.com"}, "text"),
    ({"kind": "message", "text": "The winter edit"}, "spot"),
])
def test_a_bad_overlay_names_its_field(studio: Studio, body: dict[str, Any],
                                       field: str) -> None:
    refused = studio.post("overlays", **body)
    assert refused.status_code == 422 and refused.json()["code"] == "invalid_overlay"
    assert refused.json()["fields"] == [field] and studio.sets.operations == []


def test_a_message_shows_its_place_and_can_be_removed(studio: Studio) -> None:
    words = {"kind": "message", "text": "The winter edit", "spot": "bottom_left"}
    studio.done(studio.post("overlays", **words))
    assert studio.item(VISUAL)["version"]["overlays"] == [words]
    studio.done(studio.post("overlays", name="off", kind="none", expected_version=2))
    assert studio.item(VISUAL)["version"]["overlays"] == []


def test_a_second_overlay_is_added_and_a_late_request_is_stale(studio: Studio) -> None:
    studio.done(studio.post("overlays", kind="discount", percent=20))
    late = studio.post("overlays", name="late", kind="cta")
    assert late.status_code == 409 and late.json()["code"] == "stale_version"
    studio.done(studio.post("overlays", name="next", kind="cta", expected_version=2))
    version = studio.item(VISUAL)["version"]
    assert version["overlays"] == [
        {"kind": "discount", "text": "20% OFF", "spot": None},
        {"kind": "cta", "text": "Shop Now", "spot": None}]
    assert version["origin"] == "overlay" and "model" not in version
    # Both were drawn from the picture the model made, so nothing is drawn twice.
    assert version["parent_version_id"] == studio.history(VISUAL).json()["versions"][-1][
        "version"]["id"]


def test_a_manual_edit_is_checked_before_anything_is_queued(studio: Studio) -> None:
    same = studio.post("edit", TEXT, "same", headline="Summer lawn")
    assert (same.status_code, same.json()["code"]) == (409, "nothing_to_change")
    empty = studio.post("edit", TEXT, "empty")
    assert (empty.status_code, empty.json()["code"]) == (409, "nothing_to_change")
    broken = studio.post("edit", TEXT, "broken", headline="x" * 80,
                         primary_text="Order at www.example.com", cta="SIGN_UP")
    assert (broken.status_code, broken.json()["code"]) == (422, "invalid_edit")
    findings = broken.json()["findings"]
    assert {finding["field"] for finding in findings} >= {"headline", "primary_text", "cta"}
    assert studio.sets.operations == []
    # A field left out keeps its value; the language and the tone cannot be sent at all.
    edited = studio.done(studio.post("edit", TEXT, "good", headline="  Lawn for every day  ",
                                     hashtags=["#lawn", "#summer"]))
    assert edited.copy["headline"] == "Lawn for every day"
    assert edited.copy["hashtags"] == ["#lawn", "#summer"]
    assert (edited.copy["primary_text"], edited.copy["tone"]) == (
        "A lawn suit for summer.", "warm")
    assert (edited.origin, edited.model) == ("edited", None)


def test_any_earlier_version_can_be_restored(studio: Studio) -> None:
    first = studio.item(TEXT)["version"]["id"]
    studio.done(studio.post("edit", TEXT, headline="Lawn for every day"))
    shown = studio.item(TEXT)["version"]
    already = studio.post("restore", TEXT, "already", version_id=shown["id"],
                          expected_version=2)
    assert (already.status_code, already.json()["code"]) == (409, "already_current")
    other = studio.item(TEXT + 1)["version"]["id"]
    for name, version_id in [("other-item", other), ("unknown", str(uuid4()))]:
        missing = studio.post("restore", TEXT, name, version_id=version_id, expected_version=2)
        assert (missing.status_code, missing.json()["code"]) == (404, "not_found")
    assert studio.post("restore", TEXT, "bad", version_id="1", expected_version=2
                       ).status_code == 422
    restored = studio.done(studio.post("restore", TEXT, version_id=first, expected_version=2))
    assert restored.copy["headline"] == "Summer lawn" and restored.origin == "restored"
    numbers = [e["version"]["number"] for e in studio.history(TEXT).json()["versions"]]
    assert numbers == [3, 2, 1]


# Database races --------------------------------------------------------------------------


@pytest.mark.parametrize(("sqlstate", "status", "code"), [
    ("AD006", 409, "content_locked"), ("AD007", 403, "forbidden"),
    ("23505", 409, "item_in_progress"), ("23514", 409, "stale_version"),
])
def test_a_rule_the_database_enforces_reads_as_a_refusal(
        studio: Studio, sqlstate: str, status: int, code: GenerationRefusal) -> None:
    class Raced(psycopg.errors.Error):
        pass

    Raced.sqlstate = sqlstate
    studio.store.database_error = Raced("raced")
    refused = studio.post("overlays", kind="cta")
    assert (refused.status_code, refused.json()["code"]) == (status, code)


def test_an_unknown_database_error_is_not_dressed_up(studio: Studio) -> None:
    studio.store.database_error = psycopg.errors.Error("unexpected")
    client = TestClient(studio.client.app, raise_server_exceptions=False)
    item_id = studio.item(VISUAL)["id"]
    failed = client.post(f"{BASE}/{studio.set_id}/items/{item_id}/overlays",
                         json={"expected_version": 1, "kind": "cta"},
                         headers={"Idempotency-Key": "studio-unexpected"})
    assert failed.status_code == 500


# A set and an item action never run together ---------------------------------------------


def test_a_new_set_and_a_retry_wait_for_an_item_action(studio: Studio) -> None:
    job = UUID(studio.post("regenerate").json()["job_id"])
    asked = studio.client.post(BASE, json={"expected_revision": 1},
                               headers={"Idempotency-Key": "studio-new-set"})
    assert (asked.status_code, asked.json()["code"]) == (409, "item_in_progress")
    studio.store.finish(job)
    again = studio.client.post(BASE, json={"expected_revision": 1},
                               headers={"Idempotency-Key": "studio-new-set-2"})
    assert again.status_code == 202


# History ---------------------------------------------------------------------------------


def test_the_history_of_an_item_is_open_to_every_member_in_any_state(studio: Studio) -> None:
    studio.done(studio.post("overlays", kind="cta"))
    studio.sets.state = replace(studio.sets.state, images=(uuid4(),), editable=False)
    viewer = Studio(MemberRole.VIEWER, studio)
    read = viewer.history(VISUAL)
    assert read.status_code == 200
    entries = read.json()["versions"]
    assert [e["version"]["origin"] for e in entries] == ["overlay", "repaired"]
    assert all(e["current"] is False and e["kind"] == "visual" for e in entries)
    assert entries[0]["version"]["format_check"]["outcome"] == "passed"
    item_id = studio.item(VISUAL)["id"]
    for path in (f"{BASE}/{uuid4()}/items/{item_id}/history",
                 f"{BASE}/{studio.set_id}/items/{uuid4()}/history",
                 f"/v1/campaigns/{uuid4()}/generations/{studio.set_id}/items/{item_id}/history"):
        assert viewer.client.get(path).status_code == 404


def test_the_campaign_history_is_paged_and_keeps_stale_sets(studio: Studio) -> None:
    studio.done(studio.post("edit", TEXT, headline="Lawn for every day"))
    studio.done(studio.post("overlays", kind="cta"))
    studio.sets.state = replace(studio.sets.state, images=(uuid4(),))  # the set is stale now
    url = f"/v1/campaigns/{CAMPAIGN}/content-history"
    seen: list[dict[str, Any]] = []
    cursor: str | None = None
    for _ in range(4):
        page = studio.client.get(url, params={"limit": 3, **({"cursor": cursor} if cursor
                                                             else {})})
        assert page.status_code == 200 and len(page.json()["versions"]) <= 3
        seen += page.json()["versions"]
        cursor = page.json()["next_cursor"]
        if cursor is None:
            break
    assert len(seen) == 9 and len({e["version"]["id"] for e in seen}) == 9
    assert [e["action"] for e in seen[:2]] == ["overlay", "edit"]
    assert all(e["current"] is False for e in seen) and sum(e["shown"] for e in seen) == 7
    assert {e["kind"] for e in seen} == {"visual", "copy"}
    whole = studio.client.get(url).json()
    assert len(whole["versions"]) == 9 and whole["next_cursor"] is None

    bad = studio.client.get(url, params={"cursor": "not-a-cursor"})
    assert (bad.status_code, bad.json()["code"]) == (422, "invalid_cursor")
    assert studio.client.get(url, params={"limit": 0}).status_code == 422
    assert studio.client.get(url, params={"limit": 201}).status_code == 422
    assert studio.client.get(f"/v1/campaigns/{uuid4()}/content-history").status_code == 404


def test_without_a_store_the_routes_answer_503() -> None:
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(router)
    app.dependency_overrides[current_member] = lambda: Member(
        uuid4(), BUSINESS, uuid4(), MemberRole.OWNER, "user_actor", "org_A")
    down = TestClient(app).get(f"/v1/campaigns/{CAMPAIGN}/content-history")
    assert down.status_code == 503 and down.json()["code"] == "generation_unavailable"


# Tables that must agree ------------------------------------------------------------------


def test_every_refusal_has_an_answer_and_every_paid_work_a_quote() -> None:
    assert set(get_args(GenerationRefusal)) == set(REFUSALS)
    assert set(get_args(QuotableOperation)) == QUOTABLE
    assert PAID_OPERATIONS <= QUOTABLE
