"""Model library and quote routes on in-memory stores that apply the domain rules."""

from datetime import datetime
from typing import Any
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from test_idempotency import FakeKeys

from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import install_error_handlers
from adaura.api.routes.billing import router as billing_router
from adaura.api.routes.models import router
from adaura.domain.ai_models import AiJob
from adaura.domain.billing.spend_guard import Spend
from adaura.domain.creative.assets import AssetKind, AssetStatus
from adaura.domain.creative.models import CONSENT_TEXT, CONSENT_VERSION, ModelStatus
from adaura.domain.identity.roles import MemberRole
from tests.unit.creative_fakes import CAPS, NOW, FakeModels, FakeQuotes

BUSINESS = uuid4()
CONSENT = {"statement_version": CONSENT_VERSION, "confirmed": True}
WANTED = {"display_name": "Studio model", "pose": "standing_front",
          "direction": "A woman in her thirties, plain studio background."}


def build(role: MemberRole = MemberRole.EDITOR, *, provider_on: bool = True,
          caps: Any = CAPS) -> tuple[TestClient, FakeModels]:
    store = FakeModels()
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(router)
    app.include_router(billing_router)
    app.state.models = store
    app.state.quotes = FakeQuotes(store.ledger)
    app.state.idempotency = FakeKeys()
    app.state.ai_caps = caps
    # Only its own model matters: the others being on does not help.
    app.state.ai_jobs_on = frozenset(AiJob) - (
        frozenset() if provider_on else {AiJob.FASHION_MODEL})
    actor = Member(uuid4(), BUSINESS, uuid4(), role, "user_actor", "org_A")
    app.state.actor = actor
    app.dependency_overrides[current_member] = lambda: actor
    return TestClient(app), store


def key(name: str) -> dict[str, str]:
    return {"Idempotency-Key": f"model-{name}"}


def upload(client: TestClient, asset_id: Any, name: str = "one", **body: Any) -> Any:
    payload = {"asset_id": str(asset_id), "display_name": "Ayesha", "consent": CONSENT, **body}
    return client.post("/v1/models/upload", json=payload, headers=key(name))


def generate(client: TestClient, name: str = "gen", **body: Any) -> Any:
    return client.post("/v1/models/generate", json={**WANTED, **body}, headers=key(name))


def test_the_consent_statement_is_served_with_its_version() -> None:
    client, _ = build(MemberRole.VIEWER)
    assert client.get("/v1/models/consent").json() == {
        "statement_version": CONSENT_VERSION, "text": CONSENT_TEXT}


def test_a_model_photo_with_consent_becomes_a_ready_model() -> None:
    client, store = build()
    photo = store.photo()
    response = upload(client, photo, display_name="  Ayesha   K. ")
    assert response.status_code == 201
    body = response.json()
    assert (body["display_name"], body["source"], body["status"]) == (
        "Ayesha K.", "uploaded", "ready")
    assert body["asset_id"] == str(photo) and body["usable"] is True
    assert body["description"] is None and body["job_id"] is None
    [(version, confirmed_by)] = store.consents.values()
    assert version == CONSENT_VERSION and confirmed_by == client.app.state.actor.user_id  # type: ignore[attr-defined]


@pytest.mark.parametrize("consent", [
    {"statement_version": CONSENT_VERSION, "confirmed": False},
    {"statement_version": "model-consent.v0", "confirmed": True},
])
def test_an_upload_without_the_current_consent_is_refused(consent: dict[str, Any]) -> None:
    client, store = build()
    refused = upload(client, store.photo(), consent=consent)
    assert refused.status_code == 422 and refused.json()["code"] == "consent_required"
    assert "consent" in refused.json()["field_errors"] and store.models == {}


def test_only_a_checked_unused_model_photo_can_be_a_model() -> None:
    client, store = build()
    candidates = [
        uuid4(),  # unknown, or another business's
        store.photo(kind=AssetKind.PRODUCT),
        store.photo(status=AssetStatus.PENDING),
        store.photo(status=AssetStatus.REJECTED),
        store.photo(removed=True),
    ]
    for index, asset_id in enumerate(candidates):
        refused = upload(client, asset_id, f"bad-{index}")
        assert refused.status_code == 422 and refused.json()["code"] == "asset_not_usable"
    photo = store.photo()
    assert upload(client, photo, "first").status_code == 201
    again = upload(client, photo, "second")
    assert again.status_code == 422 and again.json()["code"] == "asset_not_usable"


@pytest.mark.parametrize("name", ["", "   ", "x" * 81, "see www.example.com", "a​b"])
def test_a_bad_name_is_refused(name: str) -> None:
    client, store = build()
    refused = upload(client, store.photo(), display_name=name)
    assert refused.status_code == 422 and refused.json()["code"] == "invalid_name"


def test_generating_a_model_holds_credits_and_answers_with_the_job() -> None:
    client, store = build()
    response = generate(client, appearance=" tall ", rate_version=1)
    assert response.status_code == 202
    body = response.json()
    assert body["model"]["status"] == "generating" and body["model"]["usable"] is False
    assert body["model"]["description"] == {
        "appearance": "tall", "pose": "standing_front", "direction": WANTED["direction"]}
    assert body["job_id"] == body["model"]["job_id"]
    assert store.ledger.credits == 6 and store.ledger.held == ["model.generate"]
    # The same key replays the first answer and holds nothing more.
    replay = generate(client, appearance=" tall ", rate_version=1)
    assert replay.status_code == 202 and replay.json() == body
    assert replay.headers["Idempotent-Replayed"] == "true" and store.ledger.credits == 6


@pytest.mark.parametrize("change", [
    {"pose": "sitting"},
    {"direction": "   "},
    {"direction": "d" * 501},
    {"appearance": "a" * 121},
    {"direction": "Use https://example.com/ref as the look."},
    {"direction": "Plain‮override"},
])
def test_a_bad_description_is_refused_before_any_hold(change: dict[str, Any]) -> None:
    client, store = build()
    refused = generate(client, **change)
    assert refused.status_code == 422 and refused.json()["code"] == "invalid_description"
    assert store.ledger.credits == 10 and store.models == {}


def test_a_paid_request_is_refused_in_a_fixed_order_and_holds_nothing() -> None:
    # Every problem at once: the business cap is the answer.
    client, store = build(provider_on=False)
    store.ledger.credits = 0
    store.ledger.spend = Spend(200, 0, 60_000_000)
    capped = generate(client, "cap", rate_version=9)
    assert capped.status_code == 429 and capped.json()["code"] == "ai_budget_reached"
    assert int(capped.headers["Retry-After"]) == 12 * 3600 + 1
    assert datetime.fromisoformat(capped.json()["resets_at"]) > NOW
    # Then the platform cap.
    store.ledger.spend = Spend(0, 0, 50_000_000)
    paused = generate(client, "pause", rate_version=9)
    assert paused.status_code == 503 and paused.json()["code"] == "ai_paused"
    assert "Retry-After" in paused.headers
    # Then the provider switch.
    store.ledger.spend = Spend(0, 0, 0)
    off = generate(client, "off", rate_version=9)
    assert off.status_code == 503 and off.json()["code"] == "generation_unavailable"
    assert store.ledger.held == [] and store.models == {}


def test_a_changed_rate_or_a_short_balance_is_refused_with_the_numbers() -> None:
    client, store = build()
    store.ledger.rates["model.generate"] = (2, 6)
    changed = generate(client, "rate", rate_version=1)
    assert changed.status_code == 409 and changed.json()["code"] == "quote_changed"
    assert changed.json()["quote"] == {"operation": "model.generate", "credits": 6,
                                       "rate_version": 2, "available": 10, "affordable": True}
    store.ledger.credits = 5
    short = generate(client, "short", rate_version=2)
    assert short.status_code == 402 and short.json()["code"] == "insufficient_credits"
    assert (short.json()["required"], short.json()["available"]) == (6, 5)
    assert store.ledger.held == [] and store.models == {}
    # Without a rate version the current rate is used.
    store.ledger.credits = 6
    assert generate(client, "any").status_code == 202


def test_a_cap_refusal_is_not_remembered_for_its_key() -> None:
    client, store = build()
    store.ledger.spend = Spend(200, 0, 0)
    assert generate(client, "retry").status_code == 429
    store.ledger.spend = Spend(0, 0, 0)
    assert generate(client, "retry").status_code == 202


def test_the_library_lists_and_reads_models_and_hides_archived_ones() -> None:
    client, store = build(MemberRole.VIEWER)
    kept = store.ready()
    failed = store.ready(status=ModelStatus.FAILED, asset_id=None,
                         failure_code="model_refused")
    archived = store.ready(archived_at=NOW)
    listed = client.get("/v1/models").json()
    assert {m["id"] for m in listed["models"]} == {str(kept.id), str(failed.id)}
    assert listed["can_edit"] is False
    everything = client.get("/v1/models", params={"include_archived": "true"}).json()
    assert len(everything["models"]) == 3
    one = client.get(f"/v1/models/{failed.id}").json()
    assert one["usable"] is False and "Change the description" in one["failure_message"]
    assert client.get(f"/v1/models/{archived.id}").json()["usable"] is False
    missing = client.get(f"/v1/models/{uuid4()}")
    assert missing.status_code == 404 and missing.json()["code"] == "not_found"


def test_archiving_is_one_way_and_checks_the_revision() -> None:
    client, store = build()
    model = store.ready()
    path = f"/v1/models/{model.id}/archive"
    stale = client.post(path, json={"expected_revision": 7}, headers=key("stale"))
    assert stale.status_code == 409 and stale.json()["code"] == "stale_revision"
    done = client.post(path, json={"expected_revision": 1}, headers=key("done"))
    assert done.status_code == 200 and done.json()["archived_at"] is not None
    assert done.json()["usable"] is False and store.superseded_for == [model.id]
    again = client.post(path, json={"expected_revision": 2}, headers=key("again"))
    assert again.status_code == 409 and again.json()["code"] == "already_archived"
    unknown = client.post(f"/v1/models/{uuid4()}/archive", json={"expected_revision": 1},
                          headers=key("unknown"))
    assert unknown.status_code == 404


def test_viewers_and_missing_keys_are_refused() -> None:
    client, store = build(MemberRole.VIEWER)
    assert upload(client, store.photo()).status_code == 403
    assert generate(client).status_code == 403
    model = store.ready()
    assert client.post(f"/v1/models/{model.id}/archive", json={"expected_revision": 1},
                       headers=key("v")).status_code == 403
    editor, _ = build()
    assert editor.post("/v1/models/generate", json=WANTED).status_code == 400


def test_the_routes_answer_503_without_their_store_or_settings() -> None:
    client, _ = build()
    client.app.state.ai_caps = None  # type: ignore[attr-defined]
    unset = generate(client, "unset")
    assert unset.status_code == 503 and unset.json()["code"] == "generation_unavailable"
    client.app.state.models = None  # type: ignore[attr-defined]
    assert client.get("/v1/models").status_code == 503
    client.app.state.quotes = None  # type: ignore[attr-defined]
    down = client.get("/v1/billing/quote", params={"operation": "model.generate"})
    assert down.status_code == 503 and down.json()["code"] == "billing_unavailable"


def test_the_quote_shows_the_price_before_the_click() -> None:
    client, store = build(MemberRole.VIEWER)
    quote = client.get("/v1/billing/quote", params={"operation": "fitting.generate"})
    assert quote.json() == {"operation": "fitting.generate", "credits": 4, "rate_version": 1,
                            "available": 10, "affordable": True}
    store.ledger.credits = 3
    short = client.get("/v1/billing/quote", params={"operation": "model.generate"}).json()
    assert short["affordable"] is False and short["available"] == 3
    assert store.ledger.held == []
    unknown = client.get("/v1/billing/quote", params={"operation": "plan.generate"})
    assert unknown.status_code == 422
