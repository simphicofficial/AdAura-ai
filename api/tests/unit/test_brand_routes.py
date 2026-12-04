from dataclasses import replace
from datetime import UTC, datetime
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient

from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import install_error_handlers
from adaura.api.routes.brand import router
from adaura.domain.brand.profile import BrandFields, BrandState, SetupState
from adaura.domain.brand.rules import BrandRefused, SavePlan
from adaura.domain.identity.roles import MemberRole

BUSINESS = uuid4()
FULL = {
    "brand_name": "Noor Threads",
    "fashion_category": "Ready-to-wear",
    "product_description": "Embroidered lawn suits",
    "target_audience": "Women 22-45",
    "primary_market": "Lahore",
    "copy_language": "roman_urdu",
    "brand_voice": "Elegant and warm",
    "visual_treatment": "lifestyle",
    "monthly_budget": "150000",
}


class FakeBrand:
    def __init__(self) -> None:
        fields = BrandFields(brand_name="Noor Threads")
        self.state = BrandState(fields, SetupState.NOT_STARTED, None, 0, 0)
        self.saves = 0

    async def get(self, member: Member) -> BrandState:
        return self.state

    async def save(self, member: Member, plan: SavePlan, expected_revision: int) -> BrandState:
        if expected_revision != self.state.revision:
            raise BrandRefused("stale_revision")
        self.saves += 1
        self.state = replace(
            self.state,
            fields=plan.fields,
            setup_state=plan.setup_state,
            return_step=plan.return_step,
            revision=self.state.revision + 1,
            version=self.state.version + (1 if plan.content_changed else 0),
            updated_at=datetime(2026, 12, 5, tzinfo=UTC),
        )
        return self.state


def build(role: MemberRole, store: FakeBrand | None = None) -> tuple[TestClient, FakeBrand]:
    store = store or FakeBrand()
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(router)
    app.state.brand = store
    actor = Member(uuid4(), BUSINESS, uuid4(), role, "user_actor", "org_A")
    app.dependency_overrides[current_member] = lambda: actor
    return TestClient(app), store


def put(client: TestClient, **body: object):  # type: ignore[no-untyped-def]
    return client.put("/v1/brand", json={"expected_revision": 0, **body})


def test_new_business_starts_not_started_with_its_name_prefilled() -> None:
    client, _ = build(MemberRole.VIEWER)
    body = client.get("/v1/brand").json()
    assert body["setup_state"] == "not_started" and body["revision"] == 0
    assert body["fields"]["brand_name"] == "Noor Threads"
    assert body["is_complete"] is False and body["can_edit"] is False
    assert "monthly_budget" in body["missing_fields"]


def test_viewer_cannot_save_403() -> None:
    client, store = build(MemberRole.VIEWER)
    response = put(client, fields={"brand_name": "x"})
    assert response.status_code == 403 and response.json()["code"] == "forbidden"
    assert store.saves == 0


def test_skip_saves_a_partial_draft_and_the_return_step() -> None:
    client, _ = build(MemberRole.EDITOR)
    draft = {"brand_name": "Noor", "primary_market": "Lahore"}
    response = put(client, fields=draft, action="skip", return_step=2)
    assert response.status_code == 200
    body = response.json()
    assert body["setup_state"] == "deferred" and body["return_step"] == 2
    assert body["fields"]["primary_market"] == "Lahore" and body["revision"] == 1
    assert body["can_edit"] is True and body["is_complete"] is False
    assert client.get("/v1/brand").json()["fields"]["primary_market"] == "Lahore"


def test_finish_with_missing_fields_is_422_with_field_errors() -> None:
    client, store = build(MemberRole.OWNER)
    response = put(client, fields={"brand_name": "Noor"}, action="finish")
    body = response.json()
    assert response.status_code == 422 and body["code"] == "incomplete"
    assert "monthly_budget" in body["field_errors"] and "brand_name" not in body["field_errors"]
    assert store.saves == 0


def test_finish_completes_and_a_later_edit_creates_a_new_version() -> None:
    client, _ = build(MemberRole.OWNER)
    done = put(client, fields=FULL, action="finish").json()
    assert done["is_complete"] is True and done["missing_fields"] == [] and done["version"] == 1
    edited = client.put(
        "/v1/brand",
        json={"expected_revision": done["revision"], "fields": {"brand_voice": "Minimal"}},
    ).json()
    assert edited["version"] == 2 and edited["revision"] == done["revision"] + 1


def test_stale_revision_is_409_with_the_current_revision() -> None:
    client, store = build(MemberRole.OWNER)
    put(client, fields={"brand_name": "A"})
    response = put(client, fields={"brand_name": "B"})
    body = response.json()
    assert response.status_code == 409 and body["code"] == "stale_revision"
    assert body["current_revision"] == store.state.revision == 1


def test_invalid_input_is_422_with_field_errors() -> None:
    client, store = build(MemberRole.OWNER)
    response = put(client, fields={"accent_color": "purple", "copy_language": "klingon"})
    body = response.json()
    assert response.status_code == 422 and body["code"] == "invalid_input"
    assert {"fields.accent_color", "fields.copy_language"} <= set(body["field_errors"])
    assert store.saves == 0


def test_negative_budget_and_bad_step_are_rejected() -> None:
    client, _ = build(MemberRole.OWNER)
    assert put(client, fields={"monthly_budget": "-1"}).status_code == 422
    assert put(client, action="skip", return_step=9).status_code == 422


def test_store_not_configured_is_503() -> None:
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(router)
    actor = Member(uuid4(), BUSINESS, uuid4(), MemberRole.OWNER, "u", "o")
    app.dependency_overrides[current_member] = lambda: actor
    response = TestClient(app).get("/v1/brand")
    assert response.status_code == 503 and response.json()["code"] == "brand_unavailable"
