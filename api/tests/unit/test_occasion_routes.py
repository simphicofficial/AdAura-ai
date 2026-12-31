from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from adaura.adapters.occasions import Calendar, CalendarPage, Window
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import install_error_handlers
from adaura.api.routes import occasions as routes
from adaura.domain.brand.profile import BrandFields, BrandState, SetupState
from adaura.domain.identity.roles import MemberRole
from adaura.domain.planning.occasions import (
    DEFAULT_SETTINGS,
    CatalogOccasion,
    CustomInput,
    CustomOccasion,
    Kind,
    OccasionRefused,
    Override,
    Region,
    Settings,
    parse_rule,
)

BUSINESS = uuid4()
KEY = {"Idempotency-Key": "occasion-1"}
# 20:00 UTC on 5 March 2026 is already 6 March in Karachi: Eid-ul-Fitr 1447 is 14 days away.
NOW = datetime(2026, 3, 5, 20, 0, tzinfo=UTC)
EID = CatalogOccasion(uuid4(), "eid_ul_fitr", "Eid-ul-Fitr", Kind.LUNAR,
                      frozenset(Region), parse_rule(Kind.LUNAR, {"month": 10, "day": 1,
                                                                 "offset_days": 0}),
                      ("#EidUlFitr",), 28, "Festive")
NEW_YEAR = CatalogOccasion(uuid4(), "new_year", "New Year", Kind.FIXED, frozenset(Region),
                           parse_rule(Kind.FIXED, {"month": 1, "day": 1}), ("#NewYear",), 14,
                           "Fresh")
DIWALI = CatalogOccasion(uuid4(), "diwali", "Diwali", Kind.MAINTAINED, frozenset({Region.IN}),
                         parse_rule(Kind.MAINTAINED, {"dates": {"2026": "2026-11-08"}}),
                         ("#Diwali",), 28, "Festive")


class FakeOccasions:
    def __init__(self) -> None:
        self.saved: dict[UUID, Settings] = {}
        self.customs: dict[UUID, tuple[UUID, CustomOccasion]] = {}
        self.overrides: dict[tuple[UUID, UUID, str], Override] = {}

    async def settings(self, member: Member) -> Settings:
        return self.saved.get(member.business_id, DEFAULT_SETTINGS)

    async def save_settings(self, member: Member, region: Region, timezone: str,
                            expected_revision: int) -> Settings:
        current = await self.settings(member)
        if current.revision != expected_revision:
            raise OccasionRefused("stale_revision")
        self.saved[member.business_id] = Settings(region, timezone, current.revision + 1)
        return self.saved[member.business_id]

    async def page(self, member: Member,
                   window: Callable[[Settings], Window]) -> CalendarPage:
        settings = await self.settings(member)
        return CalendarPage(Calendar(
            settings, [EID, NEW_YEAR, DIWALI],
            [c for b, c in self.customs.values() if b == member.business_id],
            [o for (b, _, _), o in self.overrides.items() if b == member.business_id],
        ), window(settings), "Noor Threads")

    async def catalog_occasion(self, member: Member,
                               occasion_id: UUID) -> CatalogOccasion | None:
        return next((o for o in (EID, NEW_YEAR, DIWALI) if o.id == occasion_id), None)

    async def create_custom(self, member: Member, custom: CustomInput) -> CustomOccasion:
        created = CustomOccasion(uuid4(), custom.name, custom.starts_on, custom.ends_on,
                                 custom.region, custom.hashtags, custom.lead_days, custom.note)
        self.customs[created.id] = (member.business_id, created)
        return created

    async def delete_custom(self, member: Member, occasion_id: UUID) -> bool:
        found = self.customs.get(occasion_id)
        if found is None or found[0] != member.business_id:
            return False
        del self.customs[occasion_id]
        return True

    async def set_override(self, member: Member, override: Override) -> Override:
        self.overrides[(member.business_id, override.occasion_id, override.occurrence)] = override
        return override

    async def clear_override(self, member: Member, occasion_id: UUID, occurrence: str) -> bool:
        return self.overrides.pop((member.business_id, occasion_id, occurrence), None) is not None


class FakeBrand:
    async def get(self, member: Member) -> BrandState:
        return BrandState(BrandFields(brand_name="Noor Threads"), SetupState.COMPLETE, None, 3, 1)


@pytest.fixture(autouse=True)
def fixed_clock(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(routes, "utc_now", lambda: NOW)


def build(role: MemberRole = MemberRole.OWNER, store: FakeOccasions | None = None,
          business: UUID = BUSINESS) -> tuple[TestClient, FakeOccasions]:
    store = store or FakeOccasions()
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(routes.router)
    app.state.occasions = store
    app.state.brand = FakeBrand()
    actor = Member(uuid4(), business, uuid4(), role, "user_actor", "org_A")
    app.dependency_overrides[current_member] = lambda: actor
    return TestClient(app), store


def march(client: TestClient, **params: str):  # type: ignore[no-untyped-def]
    return client.get("/v1/occasions", params={"from": "2026-03-01", "to": "2026-03-31",
                                               **params})


def test_business_settings_default_to_pakistan_and_the_local_date() -> None:
    client, _ = build()
    body = client.get("/v1/business").json()
    assert body == {"region": "PK", "timezone": "Asia/Karachi", "revision": 0,
                    "saved": False, "local_date": "2026-03-06"}


def test_owner_saves_settings_with_revisions() -> None:
    client, _ = build()
    first = client.patch("/v1/business", json={"region": "IN", "timezone": "Asia/Kolkata",
                                                "expected_revision": 0})
    assert first.status_code == 200 and first.json()["revision"] == 1
    assert first.json()["saved"] is True
    stale = client.patch("/v1/business", json={"region": "BD", "expected_revision": 0})
    assert stale.status_code == 409 and stale.json()["current_revision"] == 1
    same = client.patch("/v1/business", json={"region": "IN", "expected_revision": 1})
    assert same.status_code == 200 and same.json()["revision"] == 1


def test_an_unknown_timezone_is_422() -> None:
    client, _ = build()
    response = client.patch("/v1/business", json={"timezone": "Mars/Base",
                                                   "expected_revision": 0})
    assert response.status_code == 422 and response.json()["code"] == "invalid_timezone"
    assert "timezone" in response.json()["field_errors"]


def test_list_returns_estimates_days_remaining_timing_and_hashtags() -> None:
    client, _ = build(MemberRole.VIEWER)
    body = march(client).json()
    assert body["today"] == "2026-03-06" and body["region"] == "PK"
    [eid] = body["occasions"]
    assert eid["date"] == "2026-03-20" and eid["source"] == "estimate"
    assert eid["method"] == "islamic-civil v1" and eid["days_remaining"] == 14
    assert eid["hashtags"] == ["#EidUlFitr", "#NoorThreads"]
    assert eid["timing"]["compressed"] is True
    assert [p["label"] for p in eid["timing"]["phases"]] == ["Set the direction",
                                                             "Build momentum", "Occasion day"]


def test_the_default_window_is_90_days_from_today() -> None:
    client, _ = build()
    body = client.get("/v1/occasions").json()
    assert (body["window_start"], body["window_end"]) == ("2026-03-06", "2026-06-04")


def test_a_region_filter_and_a_bad_window() -> None:
    client, _ = build()
    india = client.get("/v1/occasions", params={"from": "2026-11-01", "to": "2026-11-30",
                                                "region": "IN"}).json()
    assert [o["key"] for o in india["occasions"]] == ["diwali"]
    pakistan = client.get("/v1/occasions", params={"from": "2026-11-01", "to": "2026-11-30"})
    assert pakistan.json()["occasions"] == []
    too_long = client.get("/v1/occasions", params={"from": "2026-01-01", "to": "2027-03-01"})
    assert too_long.status_code == 422 and too_long.json()["code"] == "invalid_window"


def test_custom_occasions_are_created_idempotently_and_deleted() -> None:
    client, store = build(MemberRole.EDITOR)
    payload = {"name": "Spring edit", "starts_on": "2026-03-15", "hashtags": ["SpringEdit"],
               "lead_days": 7}
    created = client.post("/v1/occasions", json=payload, headers=KEY)
    assert created.status_code == 201
    body = created.json()
    assert body["custom"] is True and body["days_remaining"] == 9
    assert body["hashtags"] == ["#SpringEdit", "#NoorThreads"]
    assert [o["name"] for o in march(client).json()["occasions"]] == ["Spring edit",
                                                                     "Eid-ul-Fitr"]
    occasion_id = body["occasion_id"]
    assert client.delete(f"/v1/occasions/{occasion_id}").status_code == 204
    assert client.delete(f"/v1/occasions/{occasion_id}").status_code == 404
    assert store.customs == {}


def test_custom_occasion_validation() -> None:
    client, _ = build()
    for payload, code in [
        ({"name": "x", "starts_on": "2026-03-15", "ends_on": "2026-03-01"}, "invalid_value"),
        ({"name": "x", "starts_on": "2026-03-15", "hashtags": ["two words"]}, "invalid_value"),
        ({"name": "   ", "starts_on": "2026-03-15"}, "invalid_input"),
    ]:
        response = client.post("/v1/occasions", json=payload, headers=KEY | {
            "Idempotency-Key": f"k-{code}-{len(str(payload))}"})
        assert response.status_code == 422 and response.json()["code"] == code


def test_a_catalog_occasion_or_another_business_custom_cannot_be_deleted() -> None:
    client, store = build()
    assert client.delete(f"/v1/occasions/{EID.id}").status_code == 404
    custom_id = client.post("/v1/occasions", json={"name": "Mine", "starts_on": "2026-04-01"},
                            headers=KEY).json()["occasion_id"]
    outsider, _ = build(store=store, business=uuid4())
    assert outsider.delete(f"/v1/occasions/{custom_id}").status_code == 404
    assert UUID(custom_id) in store.customs


def test_an_override_changes_this_business_only_and_keeps_the_estimate() -> None:
    client, store = build(MemberRole.EDITOR)
    response = client.put(f"/v1/occasions/{EID.id}/override",
                          json={"occurrence": "1447", "date": "2026-03-21"})
    assert response.status_code == 200
    assert response.json() == {"occasion_id": str(EID.id), "occurrence": "1447",
                               "date": "2026-03-21", "estimated_date": "2026-03-20"}
    [eid] = march(client).json()["occasions"]
    assert eid["date"] == "2026-03-21" and eid["source"] == "override"
    assert eid["estimated_date"] == "2026-03-20" and eid["days_remaining"] == 15
    other, _ = build(store=store, business=uuid4())
    assert march(other).json()["occasions"][0]["date"] == "2026-03-20"
    cleared = client.delete(f"/v1/occasions/{EID.id}/override", params={"occurrence": "1447"})
    assert cleared.status_code == 204
    assert march(client).json()["occasions"][0]["source"] == "estimate"
    again = client.delete(f"/v1/occasions/{EID.id}/override", params={"occurrence": "1447"})
    assert again.status_code == 404


@pytest.mark.parametrize(("target", "body", "status", "code"), [
    ("new_year", {"occurrence": "2026", "date": "2026-01-02"}, 409, "not_adjustable"),
    ("eid", {"occurrence": "1447", "date": "2026-03-25"}, 422, "override_out_of_range"),
    ("diwali", {"occurrence": "2031", "date": "2031-10-20"}, 422, "unknown_occurrence"),
    ("unknown", {"occurrence": "1447", "date": "2026-03-21"}, 404, "not_found"),
    ("eid", {"occurrence": "14", "date": "2026-03-21"}, 422, "invalid_input"),
])
def test_override_refusals(target: str, body: dict[str, str], status: int, code: str) -> None:
    client, _ = build()
    ids = {"eid": EID.id, "new_year": NEW_YEAR.id, "diwali": DIWALI.id, "unknown": uuid4()}
    response = client.put(f"/v1/occasions/{ids[target]}/override", json=body)
    assert response.status_code == status and response.json()["code"] == code


def test_store_not_configured_is_503() -> None:
    client, _ = build()
    client.app.state.occasions = None  # type: ignore[attr-defined]
    response = client.get("/v1/occasions")
    assert response.status_code == 503 and response.json()["code"] == "occasions_unavailable"


def test_saved_settings_drive_the_region_and_today() -> None:
    client, store = build()
    store.saved[BUSINESS] = replace(DEFAULT_SETTINGS, region=Region.IN,
                                    timezone="America/New_York", revision=2)
    body = client.get("/v1/occasions", params={"from": "2026-11-01", "to": "2026-11-30"}).json()
    assert body["today"] == "2026-03-05" and [o["key"] for o in body["occasions"]] == ["diwali"]
