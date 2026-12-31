from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient

from adaura.adapters.campaigns import Deletion, Page, StatusChange
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import install_error_handlers
from adaura.api.routes.campaigns import router
from adaura.domain.billing.credits import NoCapacity
from adaura.domain.brand.profile import BrandFields, BrandState, SetupState
from adaura.domain.campaigns.campaigns import (
    Campaign,
    CampaignInputs,
    CampaignRefused,
    Cursor,
    EditPlan,
    Planned,
)
from adaura.domain.campaigns.lifecycle import CampaignStatus
from adaura.domain.identity.roles import MemberRole

BUSINESS = uuid4()
BRAND_VERSION = uuid4()
KEY = {"Idempotency-Key": "create-1"}
DRAFT = {
    "name": "  Eid launch ",
    "objective": "sales",
    "product_name": "Lawn suit",
    "product_description": "Three-piece embroidered",
    "presentation_mode": "on_model",
}


class FakeCampaigns:
    """In-memory store with the same visible behavior as the Postgres one."""

    def __init__(self, slots: int = 3) -> None:
        self.rows: dict[UUID, Campaign] = {}
        self.slots = slots
        self.clock = datetime(2026, 12, 5, 9, tzinfo=UTC)

    def _tick(self) -> datetime:
        self.clock += timedelta(seconds=1)
        return self.clock

    async def create(self, member: Member, inputs: CampaignInputs) -> Campaign:
        if self.slots == 0:
            raise NoCapacity("AD004")
        self.slots -= 1
        now = self._tick()
        created = Campaign(uuid4(), inputs, CampaignStatus.DRAFT, "brief", 1, BRAND_VERSION, 2,
                           member.user_id, None, now, now)
        self.rows[created.id] = created
        return created

    async def get(self, member: Member, campaign_id: UUID) -> Campaign | None:
        return self.rows.get(campaign_id) if member.business_id == BUSINESS else None

    async def detail(self, member: Member,
                     campaign_id: UUID) -> tuple[Campaign, list[StatusChange]] | None:
        found = await self.get(member, campaign_id)
        return (found, await self.history(member, campaign_id)) if found else None

    async def history(self, member: Member, campaign_id: UUID) -> list[StatusChange]:
        found = self.rows[campaign_id]
        return [StatusChange(None, CampaignStatus.DRAFT, found.created_by, found.created_at)]

    async def list(self, member: Member, status: CampaignStatus | None, after: Cursor | None,
                   limit: int) -> Page:
        rows = sorted(self.rows.values(), key=lambda c: (c.updated_at, c.id), reverse=True)
        rows = [c for c in rows if status is None or c.status is status]
        if after is not None:
            rows = [c for c in rows if (c.updated_at, c.id) < (after.updated_at, after.id)]
        page = rows[:limit]
        more = len(rows) > limit
        return Page(page, Cursor(page[-1].updated_at, page[-1].id) if more else None)

    async def latest(self, member: Member) -> Campaign | None:
        return max(self.rows.values(), key=lambda c: c.created_at, default=None)

    async def update(self, member: Member, campaign_id: UUID, plan: EditPlan,
                     expected_revision: int) -> Campaign:
        current = self.rows[campaign_id]
        if current.revision != expected_revision:
            raise CampaignRefused("stale_revision")
        updated = replace(current, inputs=plan.inputs, status=plan.status,
                          revision=current.revision + 1, updated_by=member.user_id,
                          updated_at=self._tick())
        self.rows[campaign_id] = updated
        return updated

    blocked: str | None = None
    counts_until: datetime | None = None

    async def deletion(self, member: Member, campaign_id: UUID) -> Deletion | None:
        found = await self.get(member, campaign_id)
        return found and Deletion(self.blocked, self.counts_until, found.revision)

    async def delete(self, member: Member, campaign_id: UUID,
                     expected_revision: int) -> datetime | None:
        found = await self.get(member, campaign_id)
        if found is None:
            raise CampaignRefused("not_found")
        if found.revision != expected_revision:
            raise CampaignRefused("stale_revision")
        if self.blocked:
            raise CampaignRefused(self.blocked)
        del self.rows[campaign_id]
        return self.counts_until


class FakeBrand:
    def __init__(self, complete: bool = True) -> None:
        state = SetupState.COMPLETE if complete else SetupState.DEFERRED
        self.state = BrandState(BrandFields(brand_name="Noor", product_description="Lawn"),
                                state, None, 4, 2)

    async def get(self, member: Member) -> BrandState:
        return self.state


def build(role: MemberRole = MemberRole.EDITOR, store: FakeCampaigns | None = None,
          business: UUID = BUSINESS) -> tuple[TestClient, FakeCampaigns]:
    store = store or FakeCampaigns()
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(router)
    app.state.campaigns = store
    app.state.brand = FakeBrand()
    actor = Member(uuid4(), business, uuid4(), role, "user_actor", "org_A")
    app.dependency_overrides[current_member] = lambda: actor
    return TestClient(app), store


def create(client: TestClient, **overrides: object):  # type: ignore[no-untyped-def]
    return client.post("/v1/campaigns", json={**DRAFT, **overrides}, headers=KEY)


def test_create_returns_a_trimmed_draft_with_its_brand_snapshot_and_history() -> None:
    client, store = build()
    response = create(client)
    assert response.status_code == 201
    body = response.json()
    assert body["name"] == "Eid launch" and body["status"] == "draft" and body["revision"] == 1
    assert body["brand_version_id"] == str(BRAND_VERSION) and body["brand_version"] == 2
    assert body["can_edit"] is True and "objective" in body["editable_fields"]
    assert [h["to_status"] for h in body["status_history"]] == ["draft"]
    assert store.slots == 2


def test_create_needs_an_idempotency_key() -> None:
    client, store = build()
    response = client.post("/v1/campaigns", json=DRAFT)
    assert response.status_code == 400 and response.json()["code"] == "idempotency_key_required"
    assert store.rows == {}


def test_create_without_a_free_slot_is_409_no_capacity() -> None:
    client, _ = build(store=FakeCampaigns(slots=0))
    response = create(client)
    assert response.status_code == 409 and response.json()["code"] == "no_capacity"


def test_create_with_an_incomplete_brand_is_409() -> None:
    client, store = build()

    async def refuse(member: Member, inputs: CampaignInputs) -> Campaign:
        raise CampaignRefused("brand_incomplete")

    store.create = refuse  # type: ignore[method-assign]
    response = create(client)
    assert response.status_code == 409 and response.json()["code"] == "brand_incomplete"


def test_create_validates_fields() -> None:
    client, store = build()
    response = create(client, name="   ", objective="leads", presentation_mode="flat_lay")
    body = response.json()
    assert response.status_code == 422 and body["code"] == "invalid_input"
    assert {"name", "objective", "presentation_mode"} <= set(body["field_errors"])
    assert store.rows == {}


def test_list_pages_newest_first_and_filters_by_status() -> None:
    client, store = build()
    ids = [create(client, name=f"C{i}").json()["id"] for i in range(3)]
    first = client.get("/v1/campaigns", params={"limit": 2}).json()
    assert [c["id"] for c in first["campaigns"]] == [ids[2], ids[1]]
    second = client.get("/v1/campaigns", params={"limit": 2, "cursor": first["next_cursor"]})
    assert [c["id"] for c in second.json()["campaigns"]] == [ids[0]]
    assert second.json()["next_cursor"] is None
    assert client.get("/v1/campaigns", params={"status": "active"}).json()["campaigns"] == []


def test_a_bad_cursor_is_422() -> None:
    client, _ = build()
    response = client.get("/v1/campaigns", params={"cursor": "not-a-cursor"})
    assert response.status_code == 422 and response.json()["code"] == "invalid_cursor"


def test_another_business_campaign_is_404_like_an_unknown_one() -> None:
    client, store = build()
    campaign_id = create(client).json()["id"]
    outsider, _ = build(store=store, business=uuid4())
    for path in (f"/v1/campaigns/{campaign_id}", f"/v1/campaigns/{uuid4()}"):
        response = outsider.get(path)
        assert response.status_code == 404 and response.json()["code"] == "not_found"
    patch = outsider.patch(f"/v1/campaigns/{campaign_id}",
                           json={"name": "x", "expected_revision": 1})
    assert patch.status_code == 404


def test_viewer_reads_detail_without_edit_rights() -> None:
    client, store = build()
    campaign_id = create(client).json()["id"]
    viewer, _ = build(MemberRole.VIEWER, store)
    body = viewer.get(f"/v1/campaigns/{campaign_id}").json()
    assert body["can_edit"] is False and body["editable_fields"] == []


def test_patch_edits_and_bumps_the_revision() -> None:
    client, _ = build()
    campaign_id = create(client).json()["id"]
    response = client.patch(f"/v1/campaigns/{campaign_id}",
                            json={"objective": "traffic", "expected_revision": 1})
    assert response.status_code == 200
    assert response.json()["objective"] == "traffic" and response.json()["revision"] == 2


def test_patch_with_a_stale_revision_is_409_with_the_current_one() -> None:
    client, _ = build()
    campaign_id = create(client).json()["id"]
    client.patch(f"/v1/campaigns/{campaign_id}", json={"name": "A", "expected_revision": 1})
    response = client.patch(f"/v1/campaigns/{campaign_id}",
                            json={"name": "B", "expected_revision": 1})
    body = response.json()
    assert response.status_code == 409 and body["code"] == "stale_revision"
    assert body["current_revision"] == 2


def test_patch_outside_the_editable_window_is_409_not_editable() -> None:
    client, store = build()
    campaign_id = UUID(create(client).json()["id"])
    store.rows[campaign_id] = replace(store.rows[campaign_id], status=CampaignStatus.ACTIVE)
    response = client.patch(f"/v1/campaigns/{campaign_id}",
                            json={"objective": "traffic", "expected_revision": 1})
    body = response.json()
    assert response.status_code == 409 and body["code"] == "not_editable"
    assert body["status"] == "active" and "objective" in body["field_errors"]


def test_patch_cannot_clear_a_required_field() -> None:
    client, _ = build()
    campaign_id = create(client).json()["id"]
    response = client.patch(f"/v1/campaigns/{campaign_id}",
                            json={"name": None, "expected_revision": 1})
    assert response.status_code == 422 and response.json()["code"] == "required"


def test_an_unchanged_patch_writes_nothing() -> None:
    client, _ = build()
    campaign_id = create(client).json()["id"]
    response = client.patch(f"/v1/campaigns/{campaign_id}",
                            json={"name": "Eid launch", "expected_revision": 1})
    assert response.status_code == 200 and response.json()["revision"] == 1


def test_prefill_uses_brand_then_history() -> None:
    client, _ = build()
    empty = client.get("/v1/campaigns/prefill").json()
    assert empty["objective"] is None and empty["product_description"] == "Lawn"
    assert empty["brand_complete"] is True and empty["based_on_campaign_id"] is None
    created = create(client).json()
    filled = client.get("/v1/campaigns/prefill").json()
    assert filled["objective"] == "sales" and filled["based_on_campaign_id"] == created["id"]
    assert filled["sources"]["objective"] == "history"


def test_store_not_configured_is_503() -> None:
    client, _ = build()
    client.app.state.campaigns = None  # type: ignore[attr-defined]
    response = client.get("/v1/campaigns")
    assert response.status_code == 503 and response.json()["code"] == "campaigns_unavailable"


WISHES = {"audience": " Women 25-40 ", "starts_on": "2027-01-04", "days": 21,
          "budget_minor": 400_000, "budget_kind": "daily", "currency": "PKR"}


def test_the_briefs_audience_dates_and_budget_are_saved_and_read_back() -> None:
    client, _ = build()
    created = create(client, **WISHES).json()
    assert {name: created[name] for name in WISHES} == {**WISHES, "audience": "Women 25-40"}
    assert set(WISHES) <= set(created["editable_fields"])
    path = f"/v1/campaigns/{created['id']}"
    edited = client.patch(path, json={"days": 7, "audience": " ", "expected_revision": 1}).json()
    assert (edited["days"], edited["audience"], edited["currency"]) == (7, None, "PKR")
    assert client.get(path).json()["days"] == 7


def test_the_briefs_wishes_are_optional_and_checked() -> None:
    client, _ = build()
    assert create(client).json()["budget_minor"] is None
    wrong = {"days": 91, "budget_minor": 0, "budget_kind": "hourly", "currency": "EUR",
             "audience": "x" * 501}
    answer = create(client, **wrong)
    assert answer.status_code == 422 and set(wrong) <= set(answer.json()["field_errors"])
    alone = create(client, budget_minor=5_000)
    assert (alone.status_code, alone.json()["code"]) == (422, "required")
    assert set(alone.json()["field_errors"]) == {"budget_kind", "currency"}


def test_the_list_carries_dates_budget_and_picture() -> None:
    client, store = build()
    create(client, **WISHES)
    [row] = client.get("/v1/campaigns").json()["campaigns"]
    assert row["planned"] == {"starts_on": "2027-01-04", "ends_on": "2027-01-24",
                              "total_minor": 8_400_000, "currency": "PKR", "source": "brief"}
    assert row["picture_asset_id"] is None
    [(campaign_id, stored)] = store.rows.items()
    picture = uuid4()
    store.rows[campaign_id] = replace(
        stored, picture_asset_id=picture,
        plan=Planned(date(2027, 2, 1), date(2027, 2, 9), 90_000, "USD", "plan"))
    [row] = client.get("/v1/campaigns").json()["campaigns"]
    assert row["planned"]["source"] == "plan" and row["planned"]["total_minor"] == 90_000
    assert row["picture_asset_id"] == str(picture)


RENEWAL = datetime(2027, 1, 15, tzinfo=UTC)


def test_deleting_says_first_what_it_does_and_then_hides_the_campaign() -> None:
    client, store = build()
    path = f"/v1/campaigns/{create(client).json()['id']}"
    store.counts_until = RENEWAL
    asked = client.get(f"{path}/deletion")
    assert asked.status_code == 200
    assert asked.json() == {"blocked_by": None, "counts_until": "2027-01-15T00:00:00Z",
                            "revision": 1}
    deleted = client.delete(path, params={"expected_revision": 1})
    assert deleted.status_code == 200
    assert deleted.json() == {"counts_until": "2027-01-15T00:00:00Z"}
    assert client.get(path).status_code == 404
    assert client.get(f"{path}/deletion").status_code == 404
    again = client.delete(path, params={"expected_revision": 1})
    assert again.status_code == 404 and again.json()["code"] == "not_found"


def test_a_delete_is_refused_when_live_working_or_changed() -> None:
    client, store = build()
    path = f"/v1/campaigns/{create(client).json()['id']}"
    for code in ("campaign_live", "work_in_progress"):
        store.blocked = code
        refused = client.delete(path, params={"expected_revision": 1})
        assert refused.status_code == 409 and refused.json()["code"] == code
        assert client.get(f"{path}/deletion").json()["blocked_by"] == code
    store.blocked = None
    stale = client.delete(path, params={"expected_revision": 9})
    assert stale.status_code == 409 and stale.json()["code"] == "stale_revision"
    assert client.delete(path).status_code == 422
    assert client.get(path).status_code == 200


def test_a_viewer_and_another_business_cannot_delete() -> None:
    client, store = build()
    made = create(client).json()
    path = f"/v1/campaigns/{made['id']}"
    viewer, _ = build(MemberRole.VIEWER, store)
    assert viewer.delete(path, params={"expected_revision": 1}).status_code == 403
    assert viewer.get(f"{path}/deletion").status_code == 403
    assert made["can_delete"] is True and viewer.get(path).json()["can_delete"] is False
    stranger, _ = build(store=store, business=uuid4())
    assert stranger.delete(path, params={"expected_revision": 1}).status_code == 404
    assert store.rows
