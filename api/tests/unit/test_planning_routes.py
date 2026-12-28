"""Plan routes: draft requests, reads, edits and G1 decisions against a fake store."""

from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient

from adaura.adapters.planning import Approval, DecisionResult, PlanRefused, PlanVersion
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import install_error_handlers
from adaura.api.routes import planning as routes
from adaura.domain.billing.credits import InsufficientCredits
from adaura.domain.campaigns.campaigns import Objective
from adaura.domain.identity.roles import MemberRole
from adaura.domain.planning.plans import (
    Brief,
    Budget,
    OccasionRef,
    Phase,
    PlanInvalid,
    PlanRequest,
    apply_edit,
    fingerprint,
    validate,
)

BUSINESS = uuid4()
CAMPAIGN = uuid4()
NOW = datetime(2026, 12, 5, 9, tzinfo=UTC)
TODAY = date(2026, 12, 5)
START = TODAY + timedelta(days=1)
BRIEF = Brief(
    objective=Objective.SALES, audience="Women 25-40", key_message="Lawn 2027", tone="Warm",
    starts_on=START, ends_on=START + timedelta(days=9), budget=Budget(100_000, "PKR", "lifetime"),
    phases=(Phase("Launch", START, START + timedelta(days=9), 3, 100_000, "Introduce"),),
    hashtags=("#Lawn",), occasion=OccasionRef(uuid4(), False, "1448", "Eid", START),
    rationale="Because.",
)


def version(number: int, brief: Brief = BRIEF, source: str = "generated") -> PlanVersion:
    return PlanVersion(uuid4(), CAMPAIGN, number, source, brief, fingerprint(brief),
                       "fixture-planner-v1" if source == "generated" else None,
                       "planner.v1" if source == "generated" else None, {"brand_version": 2},
                       uuid4() if source == "generated" else None, None, NOW)


class FakePlans:
    def __init__(self) -> None:
        self.stage = "brief"
        self.plans: list[PlanVersion] = []
        self.decisions: list[Approval] = []
        self.requests: list[PlanRequest] = []
        self.credits = 5

    def _own(self, member: Member, campaign_id: UUID) -> None:
        if member.business_id != BUSINESS or campaign_id != CAMPAIGN:
            raise PlanRefused("not_found")

    async def start(self, member: Member, campaign_id: UUID, request: PlanRequest) -> UUID:
        self._own(member, campaign_id)
        if self.stage == "planning":
            raise PlanRefused("plan_in_progress")
        if self.stage not in ("brief", "plan_review"):
            raise PlanRefused("not_plannable", {"stage": self.stage})
        if self.credits < 1:
            raise InsufficientCredits("AD001")
        self.credits -= 1
        self.requests.append(request)
        self.stage = "planning"
        return uuid4()

    async def versions(self, member: Member, campaign_id: UUID) -> list[PlanVersion] | None:
        try:
            self._own(member, campaign_id)
        except PlanRefused:
            return None
        return sorted(self.plans, key=lambda p: -p.version)

    async def version(self, member: Member, campaign_id: UUID,
                      number: int) -> PlanVersion | None:
        found = await self.versions(member, campaign_id) or []
        return next((p for p in found if p.version == number), None)

    async def approvals(self, member: Member, campaign_id: UUID) -> list[Approval]:
        return list(reversed(self.decisions)) if member.business_id == BUSINESS else []

    async def edit(self, member: Member, campaign_id: UUID, number: int,
                   changes: dict[str, Any]) -> PlanVersion:
        self._own(member, campaign_id)
        if self.stage != "plan_review":
            raise PlanRefused("not_reviewable", {"stage": self.stage})
        latest = self.plans[-1]
        if latest.version != number:
            raise PlanRefused("stale_version", {"current_version": latest.version})
        try:
            brief = validate(apply_edit(latest.brief, changes), TODAY)
        except PlanInvalid as invalid:
            raise PlanRefused("invalid_plan", {"field_errors": invalid.issues}) from invalid
        created = version(latest.version + 1, brief, "edited")
        self.plans.append(created)
        return created

    async def decide(self, member: Member, campaign_id: UUID, gate: str, target_version: int,
                     target_fingerprint: str, decision: str,
                     feedback: str | None) -> DecisionResult:
        self._own(member, campaign_id)
        if gate != "g1":
            raise PlanRefused("gate_unavailable")
        latest = self.plans[-1] if self.plans else None
        if self.stage != "plan_review" or latest is None or latest.version != target_version \
                or latest.fingerprint != target_fingerprint:
            raise PlanRefused("stale_version")
        approval = Approval(uuid4(), CAMPAIGN, gate, latest.id, target_version,
                            target_fingerprint, decision, feedback,  # type: ignore[arg-type]
                            member.user_id, member.role.value, NOW, None)
        self.decisions.append(approval)
        self.stage = "creative_input" if decision == "approved" else "planning"
        return DecisionResult(approval, uuid4(), self.stage)


def build(role: MemberRole = MemberRole.EDITOR, store: FakePlans | None = None,
          business: UUID = BUSINESS) -> tuple[TestClient, FakePlans]:
    store = store or FakePlans()
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(routes.router)
    app.state.plans = store
    actor = Member(uuid4(), business, uuid4(), role, "user_actor", "org_A")
    app.dependency_overrides[current_member] = lambda: actor
    return TestClient(app), store


def key(name: str) -> dict[str, str]:
    return {"Idempotency-Key": f"plan-{name}"}


PLANS = f"/v1/campaigns/{CAMPAIGN}/plans"
DECISIONS = f"/v1/campaigns/{CAMPAIGN}/decisions"


def test_a_plan_request_is_accepted_with_its_hints() -> None:
    client, store = build()
    occasion = uuid4()
    response = client.post(PLANS, json={"occasion_id": str(occasion), "budget_minor": 50_000,
                                        "budget_kind": "daily", "currency": "PKR"},
                           headers=key("a"))
    assert response.status_code == 202
    assert response.json()["stage"] == "planning"
    assert store.requests == [PlanRequest(occasion_id=occasion, budget_minor=50_000,
                                          budget_kind="daily", currency="PKR")]
    again = client.post(PLANS, json={}, headers=key("b"))
    assert again.status_code == 409 and again.json()["code"] == "plan_in_progress"


def test_a_plan_request_carries_the_audience_and_the_number_of_days() -> None:
    client, store = build()
    assert client.post(PLANS, json={"audience": "Students", "days": 30},
                       headers=key("n")).status_code == 202
    assert store.requests == [PlanRequest(audience="Students", days=30)]
    other, _ = build()
    assert other.post(PLANS, json={"days": 91}, headers=key("o")).status_code == 422


def test_plan_requests_need_a_key_valid_hints_and_credit() -> None:
    client, store = build()
    assert client.post(PLANS, json={}).status_code == 400
    bad = client.post(PLANS, json={"currency": "EUR", "budget_minor": 0}, headers=key("c"))
    assert bad.status_code == 422
    store.credits = 0
    broke = client.post(PLANS, json={}, headers=key("d"))
    assert broke.status_code == 402 and broke.json()["code"] == "insufficient_credits"
    store.stage = "creative_input"
    store.credits = 1
    late = client.post(PLANS, json={}, headers=key("e"))
    assert late.status_code == 409 and late.json()["stage"] == "creative_input"


def test_viewers_cannot_request_or_decide() -> None:
    client, _ = build(MemberRole.VIEWER)
    assert client.post(PLANS, json={}, headers=key("f")).status_code == 403
    decision = {"gate": "g1", "target_version": 1, "fingerprint": "a" * 64,
                "decision": "approved"}
    assert client.post(DECISIONS, json=decision, headers=key("g")).status_code == 403


def test_another_business_sees_404() -> None:
    client, store = build(business=uuid4())
    store.plans.append(version(1))
    assert client.get(PLANS).status_code == 404
    assert client.get(f"{PLANS}/1").status_code == 404
    response = client.post(PLANS, json={}, headers=key("h"))
    assert response.status_code == 404 and response.json()["code"] == "not_found"


def test_versions_and_one_plan_in_full() -> None:
    client, store = build(MemberRole.VIEWER)
    store.plans.append(version(1))
    listing = client.get(PLANS).json()
    assert [v["version"] for v in listing["versions"]] == [1]
    assert listing["decisions"] == []
    plan = client.get(f"{PLANS}/1").json()
    assert plan["fingerprint"] == fingerprint(BRIEF)
    assert plan["brief"]["total_minor"] == 100_000 and plan["brief"]["days"] == 10
    assert plan["brief"]["occasion"]["name"] == "Eid"
    assert plan["brief"]["placement"] == "facebook_feed"
    assert client.get(f"{PLANS}/2").status_code == 404
    assert client.get(f"{PLANS}/0").status_code == 422


def test_editing_the_latest_plan_makes_a_new_version() -> None:
    client, store = build()
    store.plans.append(version(1))
    store.stage = "plan_review"
    edited = client.patch(f"{PLANS}/1", json={"tone": "Bold", "hashtags": ["Winter"]})
    assert edited.status_code == 200
    body = edited.json()
    assert body["version"] == 2 and body["source"] == "edited"
    assert body["brief"]["tone"] == "Bold" and body["brief"]["hashtags"] == ["#Winter"]
    stale = client.patch(f"{PLANS}/1", json={"tone": "Calm"})
    assert stale.status_code == 409 and stale.json()["current_version"] == 2
    broken = client.patch(f"{PLANS}/2", json={"budget": {"amount_minor": 5, "currency": "PKR",
                                                          "kind": "lifetime"}})
    assert broken.status_code == 422
    assert "phases.allocation" in broken.json()["field_errors"]


def test_editing_outside_review_is_409() -> None:
    client, store = build()
    store.plans.append(version(1))
    response = client.patch(f"{PLANS}/1", json={"tone": "Bold"})
    assert response.status_code == 409 and response.json()["code"] == "not_reviewable"


def test_an_approval_names_the_exact_version_and_fingerprint() -> None:
    client, store = build()
    plan = version(1)
    store.plans.append(plan)
    store.stage = "plan_review"
    stale = client.post(DECISIONS, json={"gate": "g1", "target_version": 1,
                                         "fingerprint": "0" * 64, "decision": "approved"},
                        headers=key("i"))
    assert stale.status_code == 409 and stale.json()["current_version"] == 1
    payload = {"gate": "g1", "target_version": 1, "fingerprint": plan.fingerprint,
               "decision": "approved"}
    approved = client.post(DECISIONS, json=payload, headers=key("j"))
    assert approved.status_code == 202
    body = approved.json()
    assert body["stage"] == "creative_input" and body["approval"]["standing"] is True
    assert body["approval"]["role_at_decision"] == "editor"
    # Once decided the campaign has moved on: a second decision is stale, not a second effect.
    again = client.post(DECISIONS, json=payload, headers=key("j2"))
    assert again.status_code == 409
    assert len(store.decisions) == 1


def test_a_rejection_asks_for_a_new_draft() -> None:
    client, store = build(MemberRole.OWNER)
    plan = version(1)
    store.plans.append(plan)
    store.stage = "plan_review"
    rejected = client.post(DECISIONS, json={
        "gate": "g1", "target_version": 1, "fingerprint": plan.fingerprint,
        "decision": "rejected", "feedback": "Start a week later."}, headers=key("k"))
    assert rejected.status_code == 202
    assert rejected.json()["stage"] == "planning"
    assert rejected.json()["approval"]["feedback"] == "Start a week later."
    assert client.get(PLANS).json()["decisions"][0]["decision"] == "rejected"


def test_later_gates_are_not_open_yet() -> None:
    client, store = build(MemberRole.OWNER)
    store.plans.append(version(1))
    response = client.post(DECISIONS, json={"gate": "g3", "target_version": 1,
                                            "fingerprint": "a" * 64, "decision": "approved"},
                           headers=key("l"))
    assert response.status_code == 409 and response.json()["code"] == "gate_unavailable"


def test_store_not_configured_is_503() -> None:
    client, _ = build()
    client.app.state.plans = None  # type: ignore[attr-defined]
    assert client.get(PLANS).status_code == 503
