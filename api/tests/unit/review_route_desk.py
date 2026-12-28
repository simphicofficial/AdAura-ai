"""The harness of the review and selection route tests: a delivered set, the in-memory
stores behind it (which apply the real rules), and a client for one member. The fixtures
that hand it to the tests are in ``tests/unit/conftest.py``."""


from typing import Any
from uuid import UUID, uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from test_idempotency import FakeKeys

from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import install_error_handlers
from adaura.api.routes.generations import router as generations_router
from adaura.api.routes.planning import router as planning_router
from adaura.api.routes.reviews import router
from adaura.api.routes.studio import router as studio_router
from adaura.domain.ai_models import AiJob
from adaura.domain.identity.roles import MemberRole
from tests.unit.creative_fakes import CAPS
from tests.unit.generation_fakes import FakeGenerations
from tests.unit.review_fakes import FakeReviews, FakeSelections, ReviewedStudio

BUSINESS = uuid4()
CAMPAIGN = uuid4()
BASE = f"/v1/campaigns/{CAMPAIGN}"
VISUAL, TEXT = 0, 4  # positions in a delivered set of four visuals and three texts


class Desk:
    """A delivered set, the stores behind it, and a client for one member."""

    def __init__(self, role: MemberRole = MemberRole.EDITOR,
                 shared: "Desk | None" = None) -> None:
        self.sets = shared.sets if shared else FakeGenerations(CAMPAIGN)
        self.reviews = shared.reviews if shared else FakeReviews(self.sets)
        self.studio = shared.studio if shared else ReviewedStudio(self.sets, self.reviews)
        self.selections = (shared.selections if shared
                           else FakeSelections(self.sets, self.reviews))
        app = FastAPI()
        install_error_handlers(app)
        for part in (generations_router, studio_router, planning_router, router):
            app.include_router(part)
        state = app.state
        state.generations, state.studio = self.sets, self.studio
        state.reviews, state.selections = self.reviews, self.selections
        state.idempotency = FakeKeys()
        state.ai_caps = CAPS
        state.ai_jobs_on = frozenset(AiJob)
        self.app = app
        self.member = Member(uuid4(), BUSINESS, uuid4(), role, "user_actor", "org_A")
        app.dependency_overrides[current_member] = lambda: self.member
        self.client = TestClient(app)
        self.keys = 0
        if shared:
            self.set_id = shared.set_id
            return
        made = self.client.post(f"{BASE}/generations",
                                json={"expected_revision": 1, "target_visuals": 4},
                                headers={"Idempotency-Key": "review-first-set"})
        self.set_id = UUID(made.json()["set"]["id"])
        self.sets.deliver(self.set_id, 4, 3)

    # Requests ----------------------------------------------------------------------------

    def send(self, method: str, path: str, body: dict[str, Any],
             key: str | None = None) -> Any:
        self.keys += 1
        return self.client.request(
            method, f"{BASE}/{path}", json=body,
            headers={"Idempotency-Key": key or f"review-{id(self)}-{self.keys}"})

    def items(self) -> list[dict[str, Any]]:
        return list(self.client.get(f"{BASE}/generations/{self.set_id}").json()["items"])

    def shown(self, position: int) -> str:
        return str(self.items()[position]["version"]["id"])

    def listed(self) -> dict[str, Any]:
        return dict(self.client.get(f"{BASE}/reviews").json())

    def review_of(self, position: int) -> dict[str, Any]:
        version = self.shown(position)
        return next(entry["review"] for entry in self.listed()["reviews"]
                    if entry["review"]["version_id"] == version)

    def recommend(self, position: int, decision: str, key: str | None = None,
                  **body: Any) -> Any:
        review = self.review_of(position)["id"]
        return self.send("POST", f"reviews/{review}/recommendation",
                         {"decision": decision, **body}, key)

    def selection(self) -> dict[str, Any]:
        return dict(self.client.get(f"{BASE}/selection").json())

    def select(self, visual: int | None = VISUAL, text: int | None = TEXT,
               revision: int | None = None, link: str | None = None) -> Any:
        body: dict[str, Any] = {
            "expected_revision": self.selection()["revision"] if revision is None
            else revision}
        if visual is not None:
            body["visual_version_id"] = self.shown(visual)
        if text is not None:
            body["copy_version_id"] = self.shown(text)
        if link is not None:
            body["destination_url"] = link
        return self.send("PUT", "selection", body)

    def decide(self, decision: str = "approved", key: str | None = None,
               **changed: Any) -> Any:
        seen = self.selection()
        # Revision 0 is "nothing selected yet"; a decision names at least revision 1.
        body = {"gate": "g2", "target_version": max(seen["revision"], 1),
                "fingerprint": seen["fingerprint"] or "0" * 64, "decision": decision}
        return self.send("POST", "decisions", {**body, **changed}, key)

    def edit_text(self, headline: str = "Lawn for every day") -> None:
        """A free edit of the text at ``TEXT``, finished as its worker would."""
        item = self.items()[TEXT]
        started = self.send(
            "POST", f"generations/{self.set_id}/items/{item['id']}/edit",
            {"expected_version": item["version"]["number"], "headline": headline})
        assert started.status_code == 202, started.json()
        self.studio.finish(UUID(started.json()["job_id"]))
