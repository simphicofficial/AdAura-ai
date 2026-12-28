"""Upload and creative-input routes on an in-memory store that applies the domain rules."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from adaura.adapters.assets import UploadTicket, ViewLink
from adaura.adapters.storage import StorageUnavailable
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import install_error_handlers
from adaura.api.routes.assets import router
from adaura.domain.creative.assets import (
    INTENT_TTL,
    UPLOAD_KINDS,
    VIEW_TTL_SECONDS,
    VIEWABLE,
    Asset,
    AssetKind,
    AssetRefused,
    AssetStatus,
    ContentType,
    CreativeInput,
    Intent,
    RejectionReason,
    Rendition,
    check_declared,
    check_intent,
    plan_creative_input,
)
from adaura.domain.identity.roles import MemberRole

BUSINESS = uuid4()
CAMPAIGN = uuid4()
NOW = datetime(2026, 12, 6, 12, tzinfo=UTC)


class FakeAssets:
    def __init__(self) -> None:
        self.assets: dict[UUID, Asset] = {}
        self.intents: dict[UUID, Intent] = {}
        self.inputs: dict[UUID, CreativeInput] = {}
        self.campaigns: dict[UUID, str] = {CAMPAIGN: "draft"}
        self.now = NOW
        self.storage_down = False
        self.database_error: Exception | None = None

    async def create_intent(self, member: Member, content_type: str, byte_size: int,
                            kind: AssetKind = AssetKind.PRODUCT) -> UploadTicket:
        declared = check_declared(content_type, byte_size)
        if self.storage_down:
            raise StorageUnavailable("down")
        asset = Asset(uuid4(), kind, AssetStatus.PENDING, None, None, None, None,
                      None, None, None, self.now, None)
        self.assets[asset.id] = asset
        self.intents[asset.id] = Intent(asset.id, self.now + INTENT_TTL, None)
        return UploadTicket(asset, f"https://files.test/upload/{asset.id}?token=t", declared,
                            self.now + INTENT_TTL)

    async def complete(self, member: Member, asset_id: UUID) -> Asset:
        if asset_id not in self.assets:
            raise AssetRefused("not_found")
        check_intent(self.intents.get(asset_id), self.now)
        self.intents[asset_id] = replace(self.intents[asset_id], used_at=self.now)
        self.assets[asset_id] = replace(self.assets[asset_id], job_id=uuid4())
        return self.assets[asset_id]

    async def recent(self, member: Member, status: AssetStatus | None, limit: int,
                     kind: AssetKind | None = None) -> list[Asset]:
        kinds = {kind} if kind else UPLOAD_KINDS
        found = [a for a in self.assets.values()
                 if a.kind in kinds and (status is None or a.status is status)]
        return found[:limit]

    async def get(self, member: Member, asset_id: UUID) -> Asset | None:
        return self.assets.get(asset_id)

    async def view(self, member: Member, asset_id: UUID, rendition: Rendition) -> ViewLink:
        asset = self.assets.get(asset_id)
        if asset is None or rendition not in VIEWABLE:
            raise AssetRefused("not_found")
        if asset.removed_at is not None:
            raise AssetRefused("asset_removed")
        if asset.status is not AssetStatus.READY:
            raise AssetRefused("asset_not_ready")
        if self.storage_down:
            raise StorageUnavailable("down")
        return ViewLink(f"https://files.test/view/{asset_id}/{rendition.value}?token=v",
                        VIEW_TTL_SECONDS)

    async def creative_input(self, member: Member, campaign_id: UUID) -> CreativeInput:
        if campaign_id not in self.campaigns:
            raise AssetRefused("not_found")
        return self.inputs.get(campaign_id, CreativeInput(campaign_id, 0, (), None))

    async def save_creative_input(self, member: Member, campaign_id: UUID,
                                  asset_ids: list[UUID], primary: UUID,
                                  expected_revision: int) -> CreativeInput:
        if self.database_error is not None:
            raise self.database_error
        current = await self.creative_input(member, campaign_id)
        if self.campaigns[campaign_id] not in ("draft", "review"):
            raise AssetRefused("content_locked")
        if current.revision != expected_revision:
            raise AssetRefused("stale_revision")
        known = {a.id: (a.kind, a.status) for a in self.assets.values()}
        images = plan_creative_input(asset_ids, primary, known)
        saved = CreativeInput(campaign_id, current.revision + 1, images, self.now)
        self.inputs[campaign_id] = saved
        return saved

    def ready(self) -> UUID:
        asset = Asset(uuid4(), AssetKind.PRODUCT, AssetStatus.READY, None, ContentType.PNG,
                      2048, 800, 1000, "a" * 64, uuid4(), self.now, self.now)
        self.assets[asset.id] = asset
        return asset.id


def build(role: MemberRole, store: FakeAssets | None = None) -> tuple[TestClient, FakeAssets]:
    assets = store or FakeAssets()
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(router)
    app.state.assets = assets
    actor = Member(uuid4(), BUSINESS, uuid4(), role, "user_actor", "org_A")
    app.dependency_overrides[current_member] = lambda: actor
    return TestClient(app), assets


def key(name: str) -> dict[str, str]:
    return {"Idempotency-Key": f"asset-{name}"}


def start(client: TestClient, name: str = "one", **body: Any) -> Any:
    payload = {"content_type": "image/png", "byte_size": 2048, **body}
    return client.post("/v1/assets/upload-intents", json=payload, headers=key(name))


def test_an_upload_starts_with_a_link_and_a_pending_asset() -> None:
    client, assets = build(MemberRole.EDITOR)
    response = start(client)
    assert response.status_code == 201
    body = response.json()
    assert body["asset"]["status"] == "pending" and body["asset"]["job_id"] is None
    assert body["upload"] == {"url": body["upload"]["url"], "method": "PUT",
                              "headers": {"Content-Type": "image/png"}}
    assert body["upload"]["url"].startswith("https://files.test/upload/")
    assert body["max_bytes"] == 10 * 1024 * 1024
    assert datetime.fromisoformat(body["expires_at"]) == NOW + INTENT_TTL
    assert len(assets.assets) == 1


@pytest.mark.parametrize(("body", "code", "field"), [
    ({"content_type": "image/gif"}, "unsupported_type", "content_type"),
    ({"content_type": "image/svg+xml"}, "unsupported_type", "content_type"),
    ({"byte_size": 0}, "too_large", "byte_size"),
    ({"byte_size": 10 * 1024 * 1024 + 1}, "too_large", "byte_size"),
])
def test_a_wrong_type_or_size_is_refused_before_anything_is_stored(
    body: dict[str, Any], code: str, field: str
) -> None:
    client, assets = build(MemberRole.OWNER)
    response = start(client, **body)
    assert response.status_code == 422 and response.json()["code"] == code
    assert field in response.json()["field_errors"]
    assert assets.assets == {}


def test_commands_need_an_idempotency_key_and_replay_under_the_same_one() -> None:
    client, assets = build(MemberRole.EDITOR)
    missing = client.post("/v1/assets/upload-intents",
                          json={"content_type": "image/png", "byte_size": 1})
    assert missing.status_code == 400 and missing.json()["code"] == "idempotency_key_required"
    asset_id = start(client).json()["asset"]["id"]
    assert client.post(f"/v1/assets/{asset_id}/complete").status_code == 400


def test_completing_queues_the_check_once() -> None:
    client, assets = build(MemberRole.EDITOR)
    asset_id = start(client).json()["asset"]["id"]
    done = client.post(f"/v1/assets/{asset_id}/complete", headers=key("done"))
    assert done.status_code == 202
    assert done.json()["job_id"] == done.json()["asset"]["job_id"]
    again = client.post(f"/v1/assets/{asset_id}/complete", headers=key("again"))
    assert again.status_code == 409 and again.json()["code"] == "upload_used"


def test_an_expired_intent_and_an_unknown_asset_are_refused() -> None:
    client, assets = build(MemberRole.EDITOR)
    asset_id = start(client).json()["asset"]["id"]
    assets.now = NOW + INTENT_TTL + timedelta(seconds=1)
    late = client.post(f"/v1/assets/{asset_id}/complete", headers=key("late"))
    assert late.status_code == 409 and late.json()["code"] == "upload_expired"
    unknown = client.post(f"/v1/assets/{uuid4()}/complete", headers=key("unknown"))
    assert unknown.status_code == 404 and unknown.json()["code"] == "not_found"


def test_a_storage_outage_is_a_retryable_503() -> None:
    client, assets = build(MemberRole.EDITOR)
    assets.storage_down = True
    response = start(client)
    assert response.status_code == 503 and response.json()["code"] == "storage_unavailable"
    assert response.headers["Retry-After"] == "5"
    ready = assets.ready()
    view = client.get(f"/v1/assets/{ready}/view")
    assert view.status_code == 503 and view.json()["code"] == "storage_unavailable"


def test_asset_routes_answer_503_without_a_store() -> None:
    client, _ = build(MemberRole.OWNER)
    client.app.state.assets = None  # type: ignore[attr-defined]
    for response in (start(client), client.get("/v1/assets"),
                     client.get(f"/v1/campaigns/{CAMPAIGN}/creative-input")):
        assert response.status_code == 503 and response.json()["code"] == "storage_unavailable"


def test_assets_are_listed_and_read_with_their_rejection_message() -> None:
    client, assets = build(MemberRole.VIEWER)
    ready = assets.ready()
    rejected = Asset(uuid4(), AssetKind.PRODUCT, AssetStatus.REJECTED,
                     RejectionReason.TOO_SMALL, None, None, None, None, None, uuid4(), NOW, NOW)
    assets.assets[rejected.id] = rejected
    listed = client.get("/v1/assets").json()
    assert listed["can_upload"] is False and len(listed["assets"]) == 2
    only = client.get("/v1/assets", params={"status": "ready"}).json()["assets"]
    assert [a["id"] for a in only] == [str(ready)]
    one = client.get(f"/v1/assets/{rejected.id}").json()
    assert one["rejection_reason"] == "too_small" and "600 pixels" in one["rejection_message"]
    assert "sha256" not in one and "original_key" not in one
    assert client.get(f"/v1/assets/{uuid4()}").status_code == 404
    assert client.get("/v1/assets", params={"limit": 0}).status_code == 422


def test_view_links_are_only_for_checked_copies_of_ready_assets() -> None:
    client, assets = build(MemberRole.VIEWER)
    ready = assets.ready()
    preview = client.get(f"/v1/assets/{ready}/view").json()
    assert preview["expires_in"] == 300 and "/preview?" in preview["url"]
    assert "/clean?" in client.get(f"/v1/assets/{ready}/view",
                                   params={"rendition": "clean"}).json()["url"]
    original = client.get(f"/v1/assets/{ready}/view", params={"rendition": "original"})
    assert original.status_code == 422
    pending = Asset(uuid4(), AssetKind.PRODUCT, AssetStatus.PENDING, None, None, None, None,
                    None, None, None, NOW, None)
    assets.assets[pending.id] = pending
    waiting = client.get(f"/v1/assets/{pending.id}/view")
    assert waiting.status_code == 409 and waiting.json()["code"] == "asset_not_ready"
    assert client.get(f"/v1/assets/{uuid4()}/view").status_code == 404


def test_a_viewer_cannot_upload_or_change_the_creative_input() -> None:
    client, assets = build(MemberRole.VIEWER)
    ready = assets.ready()
    for response in (
        start(client),
        client.post(f"/v1/assets/{ready}/complete", headers=key("v")),
        client.put(f"/v1/campaigns/{CAMPAIGN}/creative-input",
                   json={"asset_ids": [str(ready)], "primary_asset_id": str(ready),
                         "expected_revision": 0}),
    ):
        assert response.status_code == 403 and response.json()["code"] == "forbidden"
    read = client.get(f"/v1/campaigns/{CAMPAIGN}/creative-input").json()
    assert read["revision"] == 0 and read["images"] == [] and read["can_edit"] is False


def save(client: TestClient, ids: list[UUID], primary: UUID, revision: int,
         campaign: UUID = CAMPAIGN) -> Any:
    return client.put(f"/v1/campaigns/{campaign}/creative-input",
                      json={"asset_ids": [str(i) for i in ids],
                            "primary_asset_id": str(primary), "expected_revision": revision})


def test_a_creative_input_is_saved_in_order_and_replaced_by_revision() -> None:
    client, assets = build(MemberRole.EDITOR)
    first, second = assets.ready(), assets.ready()
    saved = save(client, [second, first], first, 0)
    assert saved.status_code == 200
    body = saved.json()
    assert body["revision"] == 1 and body["primary_asset_id"] == str(first)
    assert body["max_images"] == 5 and body["can_edit"] is True
    assert [(i["asset_id"], i["position"], i["is_primary"]) for i in body["images"]] == [
        (str(second), 1, False), (str(first), 2, True)]
    stale = save(client, [first], first, 0)
    assert stale.status_code == 409 and stale.json()["code"] == "stale_revision"
    assert save(client, [first], first, 1).json()["revision"] == 2
    assert client.get(f"/v1/campaigns/{CAMPAIGN}/creative-input").json()["revision"] == 2


def test_a_creative_input_refuses_bad_lists_and_unchecked_images() -> None:
    client, assets = build(MemberRole.OWNER)
    ready = [assets.ready() for _ in range(6)]
    pending = start(client).json()["asset"]["id"]
    assert save(client, [], ready[0], 0).status_code == 422
    assert save(client, ready, ready[0], 0).status_code == 422
    twice = save(client, [ready[0], ready[0]], ready[0], 0)
    assert twice.status_code == 422 and twice.json()["code"] == "invalid_images"
    outside = save(client, ready[:2], ready[2], 0)
    assert outside.status_code == 422 and outside.json()["code"] == "invalid_primary"
    unchecked = save(client, [ready[0], UUID(pending)], ready[0], 0)
    assert unchecked.status_code == 422 and unchecked.json()["code"] == "asset_not_ready"
    foreign = save(client, [ready[0], uuid4()], ready[0], 0)
    assert foreign.status_code == 404 and foreign.json()["code"] == "not_found"
    assert assets.inputs == {}


def test_unknown_and_locked_campaigns_are_refused() -> None:
    client, assets = build(MemberRole.OWNER)
    ready = assets.ready()
    assert client.get(f"/v1/campaigns/{uuid4()}/creative-input").status_code == 404
    assert save(client, [ready], ready, 0, campaign=uuid4()).status_code == 404
    assets.campaigns[CAMPAIGN] = "active"
    locked = save(client, [ready], ready, 0)
    assert locked.status_code == 409 and locked.json()["code"] == "content_locked"


class Coded(psycopg.errors.Error):
    def __init__(self, state: str) -> None:
        self._state = state
        super().__init__(state)

    @property
    def sqlstate(self) -> str:
        return self._state


@pytest.mark.parametrize(("state", "status", "code"), [
    ("AD006", 409, "content_locked"), ("23514", 422, "invalid_images"),
    ("23503", 422, "invalid_images"),
])
def test_the_databases_own_refusals_map_to_the_same_answers(
    state: str, status: int, code: str
) -> None:
    client, assets = build(MemberRole.OWNER)
    ready = assets.ready()
    assets.database_error = Coded(state)
    response = save(client, [ready], ready, 0)
    assert response.status_code == status and response.json()["code"] == code


def test_an_unexpected_database_error_is_not_hidden() -> None:
    client, assets = build(MemberRole.OWNER)
    ready = assets.ready()
    assets.database_error = Coded("57014")
    answer = save(client, [ready], ready, 0)  # our fault, so never a 4xx
    assert (answer.status_code, answer.json()["code"]) == (500, "unexpected_error")


def test_a_model_photo_is_its_own_kind_of_upload() -> None:
    client, assets = build(MemberRole.EDITOR)
    response = start(client, "photo", kind="model_photo")
    assert response.status_code == 201 and response.json()["asset"]["kind"] == "model_photo"
    assert start(client, "made", kind="generated").status_code == 422
    assert start(client, "plain").json()["asset"]["kind"] == "product"


def test_the_list_holds_uploads_unless_a_kind_is_named() -> None:
    client, assets = build(MemberRole.VIEWER)
    product = assets.ready()
    made = Asset(uuid4(), AssetKind.GENERATED, AssetStatus.READY, None, ContentType.PNG, 2048,
                 1024, 1280, "b" * 64, uuid4(), NOW, NOW)
    assets.assets[made.id] = made
    listed = client.get("/v1/assets").json()["assets"]
    assert [a["id"] for a in listed] == [str(product)]
    generated = client.get("/v1/assets", params={"kind": "generated"}).json()["assets"]
    assert [a["id"] for a in generated] == [str(made.id)]
    assert client.get("/v1/assets", params={"kind": "video"}).status_code == 422


def test_an_image_whose_files_were_deleted_has_no_view_link() -> None:
    client, assets = build(MemberRole.VIEWER)
    asset_id = assets.ready()
    assets.assets[asset_id] = replace(assets.assets[asset_id], removed_at=NOW)
    gone = client.get(f"/v1/assets/{asset_id}/view")
    assert gone.status_code == 404 and gone.json()["code"] == "asset_removed"
    assert client.get(f"/v1/assets/{asset_id}").json()["removed_at"] is not None
