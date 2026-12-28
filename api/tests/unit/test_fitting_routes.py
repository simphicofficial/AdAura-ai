"""Model selection, fitting requests and decisions on in-memory stores that apply the domain
rules."""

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
from adaura.api.routes.fittings import router
from adaura.domain.ai_models import AiJob
from adaura.domain.billing.spend_guard import Spend
from adaura.domain.creative.fitting import PRODUCT_ONLY
from adaura.domain.creative.models import ModelStatus
from adaura.domain.identity.roles import MemberRole
from tests.unit.creative_fakes import CAPS, NOW, FakeFittings, FakeModels

BUSINESS = uuid4()
CAMPAIGN = uuid4()
BASE = f"/v1/campaigns/{CAMPAIGN}"


def build(role: MemberRole = MemberRole.EDITOR, store: FakeFittings | None = None,
          provider_on: bool = True) -> tuple[TestClient, FakeFittings]:
    fittings = store or FakeFittings(CAMPAIGN, FakeModels())
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(router)
    app.state.fittings = fittings
    app.state.idempotency = FakeKeys()
    app.state.ai_caps = CAPS
    # Only its own model matters: the others being on does not help.
    app.state.ai_jobs_on = frozenset(AiJob) - (frozenset() if provider_on else {AiJob.FITTING})
    actor = Member(uuid4(), BUSINESS, uuid4(), role, "user_actor", "org_A")
    app.dependency_overrides[current_member] = lambda: actor
    return TestClient(app), fittings


def prepared(role: MemberRole = MemberRole.EDITOR) -> tuple[TestClient, FakeFittings]:
    """A campaign with a selected model and a main product image."""
    client, store = build(role)
    store.model_id = store.models.ready().id
    store.primary = uuid4()
    return client, store


def key(name: str) -> dict[str, str]:
    return {"Idempotency-Key": f"fitting-{name}"}


def ask(client: TestClient, name: str = "ask", **body: Any) -> Any:
    return client.post(f"{BASE}/fittings", json=body, headers=key(name))


def decide(client: TestClient, fitting_id: Any, decision: str, revision: int,
           name: str | None = None) -> Any:
    return client.post(f"{BASE}/fittings/{fitting_id}/decision",
                       json={"decision": decision, "expected_revision": revision},
                       headers=key(name or f"{decision}-{fitting_id}-{revision}"))


def generated(client: TestClient, store: FakeFittings, name: str) -> UUID:
    fitting_id = UUID(ask(client, name).json()["fitting"]["id"])
    store.deliver(fitting_id)
    return fitting_id


def test_a_product_only_campaign_is_ready_and_refuses_the_model_step() -> None:
    client, store = build()
    store.mode = PRODUCT_ONLY
    overview = client.get(f"{BASE}/fittings").json()
    assert overview["readiness"] == {"ready": True, "missing": [], "accepted_fitting_id": None}
    model = store.models.ready()
    chosen = client.put(f"{BASE}/model", json={"model_id": str(model.id),
                                               "expected_revision": 1})
    assert chosen.status_code == 409 and chosen.json()["code"] == "not_on_model"
    asked = ask(client)
    assert asked.status_code == 409 and asked.json()["code"] == "not_on_model"


def test_selecting_a_model_checks_the_revision_and_the_model() -> None:
    client, store = build()
    model = store.models.ready()
    start = client.get(f"{BASE}/fittings").json()
    assert start["readiness"]["missing"] == ["model", "product_image", "fitting"]
    assert start["model"] is None and start["can_edit"] is True and start["can_decide"] is True
    stale = client.put(f"{BASE}/model", json={"model_id": str(model.id),
                                              "expected_revision": 5})
    assert stale.status_code == 409 and stale.json()["code"] == "stale_revision"
    chosen = client.put(f"{BASE}/model", json={"model_id": str(model.id),
                                               "expected_revision": 1})
    assert chosen.status_code == 200
    body = chosen.json()
    assert body["model"]["id"] == str(model.id) and body["campaign_revision"] == 2
    assert body["readiness"]["missing"] == ["product_image", "fitting"]
    unknown = client.put(f"{BASE}/model", json={"model_id": str(uuid4()),
                                                "expected_revision": 2})
    assert unknown.status_code == 404
    for unusable in (store.models.ready(archived_at=NOW),
                     store.models.ready(status=ModelStatus.GENERATING, asset_id=None)):
        refused = client.put(f"{BASE}/model", json={"model_id": str(unusable.id),
                                                    "expected_revision": 2})
        assert refused.status_code == 409 and refused.json()["code"] == "model_not_ready"
    cleared = client.put(f"{BASE}/model", json={"model_id": None, "expected_revision": 2})
    assert cleared.status_code == 200 and cleared.json()["model"] is None


def test_a_fitting_needs_a_model_and_a_main_image() -> None:
    client, store = build()
    missing = ask(client, "none")
    assert missing.status_code == 409 and missing.json()["code"] == "fitting_inputs_missing"
    assert missing.json()["missing"] == ["model", "product_image"]
    store.model_id = store.models.ready().id
    partly = ask(client, "partly")
    assert partly.json()["missing"] == ["product_image"]
    assert store.ledger.held == []


def test_requesting_a_fitting_holds_credits_and_allows_one_at_a_time() -> None:
    client, store = prepared()
    response = ask(client, "first", rate_version=1)
    assert response.status_code == 202
    body = response.json()
    assert body["fitting"]["status"] == "generating" and body["job_id"] == body["fitting"]["job_id"]
    assert body["fitting"]["model_id"] == str(store.model_id)
    assert body["fitting"]["product_asset_id"] == str(store.primary)
    assert store.ledger.credits == 6 and store.ledger.held == ["fitting.generate"]
    replay = ask(client, "first", rate_version=1)
    assert replay.json() == body and replay.headers["Idempotent-Replayed"] == "true"
    second = ask(client, "second")
    assert second.status_code == 409 and second.json()["code"] == "fitting_in_progress"
    assert store.ledger.credits == 6


def test_a_fitting_request_meets_the_same_paid_checks_as_a_model() -> None:
    client, store = prepared()
    store.ledger.spend = Spend(0, 5_000_000, 0)
    assert ask(client, "cap").json()["code"] == "ai_budget_reached"
    store.ledger.spend = Spend(0, 0, 0)
    changed = ask(client, "rate", rate_version=3)
    assert changed.status_code == 409 and changed.json()["quote"]["rate_version"] == 1
    store.ledger.credits = 3
    short = ask(client, "short")
    assert short.status_code == 402 and short.json()["required"] == 4
    off, other = build(provider_on=False)
    other.model_id = other.models.ready().id
    other.primary = uuid4()
    assert ask(off, "off").status_code == 503
    assert store.fittings == [] and other.fittings == []


def test_accepting_a_fitting_makes_the_campaign_ready() -> None:
    client, store = prepared()
    fitting_id = generated(client, store, "a")
    listed = client.get(f"{BASE}/fittings").json()
    assert listed["fittings"][0]["matches_campaign"] is True
    assert listed["readiness"] == {"ready": False, "missing": ["fitting"],
                                   "accepted_fitting_id": None}
    stale = decide(client, fitting_id, "accepted", 1)
    assert stale.status_code == 409 and stale.json()["code"] == "stale_revision"
    accepted = decide(client, fitting_id, "accepted", 2)
    assert accepted.status_code == 200 and accepted.json()["status"] == "accepted"
    assert accepted.json()["decided_by"] is not None
    ready = client.get(f"{BASE}/fittings").json()["readiness"]
    assert ready == {"ready": True, "missing": [], "accepted_fitting_id": str(fitting_id)}
    # The same key replays; a different decision afterwards is refused.
    assert decide(client, fitting_id, "accepted", 2).json()["status"] == "accepted"
    other = decide(client, fitting_id, "rejected", 3)
    assert other.status_code == 409 and other.json()["code"] == "already_decided"
    # A decided fitting answers the same whatever revision is sent.
    late = decide(client, fitting_id, "rejected", 2, name="late")
    assert late.status_code == 409 and late.json()["code"] == "already_decided"


def test_accepting_another_fitting_replaces_the_accepted_one() -> None:
    client, store = prepared()
    first = generated(client, store, "a")
    assert decide(client, first, "accepted", 2).status_code == 200
    second = generated(client, store, "b")
    assert decide(client, second, "accepted", 2).status_code == 200
    statuses = {f["id"]: f["status"] for f in client.get(f"{BASE}/fittings").json()["fittings"]}
    assert statuses == {str(first): "superseded", str(second): "accepted"}


def test_a_fitting_goes_stale_when_its_inputs_change() -> None:
    client, store = prepared()
    fitting_id = generated(client, store, "a")
    assert decide(client, fitting_id, "accepted", 2).status_code == 200
    store.primary = uuid4()
    store.changed()
    overview = client.get(f"{BASE}/fittings").json()
    assert overview["fittings"][0]["status"] == "superseded"
    assert overview["fittings"][0]["matches_campaign"] is False
    assert overview["readiness"]["missing"] == ["fitting"]
    # A generated one whose inputs moved without being marked is still refused by fingerprint.
    pending = generated(client, store, "b")
    store.primary = uuid4()
    refused = decide(client, pending, "accepted", 2)
    assert refused.status_code == 409 and refused.json()["code"] == "fitting_stale"
    # Rejecting a stale result is harmless and allowed.
    assert decide(client, pending, "rejected", 2).status_code == 200


def test_only_a_delivered_fitting_can_be_decided() -> None:
    client, store = prepared()
    running = ask(client, "run").json()["fitting"]["id"]
    refused = decide(client, running, "accepted", 1)
    assert refused.status_code == 409 and refused.json()["code"] == "not_decidable"
    unknown = decide(client, uuid4(), "accepted", 1)
    assert unknown.status_code == 404
    bad = client.post(f"{BASE}/fittings/{running}/decision",
                      json={"decision": "superseded", "expected_revision": 1},
                      headers=key("bad"))
    assert bad.status_code == 422


def test_a_campaign_past_review_is_locked() -> None:
    client, store = prepared()
    fitting_id = generated(client, store, "a")
    store.editable = False
    for response in (
        ask(client, "locked"),
        decide(client, fitting_id, "accepted", 2),
        client.put(f"{BASE}/model", json={"model_id": None, "expected_revision": 1}),
    ):
        assert response.status_code == 409 and response.json()["code"] == "content_locked"
    overview = client.get(f"{BASE}/fittings").json()
    assert overview["can_edit"] is False and overview["can_decide"] is False


def test_another_campaign_is_a_plain_404() -> None:
    client, _ = prepared()
    other = f"/v1/campaigns/{uuid4()}"
    assert client.get(f"{other}/fittings").status_code == 404
    assert client.post(f"{other}/fittings", json={}, headers=key("o")).status_code == 404
    assert client.put(f"{other}/model", json={"model_id": None,
                                              "expected_revision": 1}).status_code == 404
    assert client.post(f"{other}/fittings/{uuid4()}/decision",
                       json={"decision": "accepted", "expected_revision": 1},
                       headers=key("d")).status_code == 404


def test_viewers_can_read_but_not_change_anything() -> None:
    client, store = prepared(MemberRole.VIEWER)
    overview = client.get(f"{BASE}/fittings")
    assert overview.status_code == 200
    assert overview.json()["can_edit"] is False and overview.json()["can_decide"] is False
    assert ask(client).status_code == 403
    assert client.put(f"{BASE}/model", json={"model_id": None,
                                             "expected_revision": 1}).status_code == 403
    assert decide(client, uuid4(), "accepted", 1).status_code == 403
    assert store.fittings == []


class DatabaseRefusal(psycopg.errors.Error):
    def __init__(self, state: str) -> None:
        self._state = state
        super().__init__(state)

    @property
    def sqlstate(self) -> str:
        return self._state


@pytest.mark.parametrize(("state", "code"), [
    ("AD006", "content_locked"),
    ("23505", "fitting_in_progress"),
    ("23514", "fitting_inputs_missing"),
])
def test_the_databases_own_refusals_read_as_conflicts(state: str, code: str) -> None:
    client, store = prepared()
    store.database_error = DatabaseRefusal(state)
    raced = ask(client, state)
    assert raced.status_code == 409 and raced.json()["code"] == code
    chosen = client.put(f"{BASE}/model", json={"model_id": None, "expected_revision": 1})
    assert chosen.status_code == 409
    assert chosen.json()["code"] == ("model_not_ready" if state == "23514" else code)


def test_an_unknown_database_error_is_not_hidden() -> None:
    client, store = prepared()
    store.database_error = DatabaseRefusal("XX000")
    # Our fault, so a 500 and never a 4xx that blames the member.
    changed = client.put(f"{BASE}/model", json={"model_id": None, "expected_revision": 1})
    for answer in (ask(client, "boom"), changed):
        assert (answer.status_code, answer.json()["code"]) == (500, "unexpected_error")


def test_the_routes_answer_503_without_their_store() -> None:
    client, _ = build()
    client.app.state.fittings = None  # type: ignore[attr-defined]
    down = client.get(f"{BASE}/fittings")
    assert down.status_code == 503 and down.json()["code"] == "fittings_unavailable"
