from dataclasses import replace
from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient

from adaura.adapters.jobs import Job
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.errors import install_error_handlers
from adaura.api.routes.jobs import router as jobs_router
from adaura.api.routes.references import router
from adaura.domain.brand.references import (
    FAILURE_MESSAGES,
    FailureReason,
    ReferenceSite,
    ReferenceStatus,
    check_retry,
    plan_reference_set,
)
from adaura.domain.campaigns.jobs import JobStatus
from adaura.domain.identity.roles import MemberRole

BUSINESS = uuid4()
NOW = datetime(2026, 12, 5, tzinfo=UTC)


class FakeReferences:
    """Applies the same domain rules the Postgres store applies under its lock."""

    def __init__(self) -> None:
        self.sites: list[ReferenceSite] = []

    async def current(self, member: Member) -> list[ReferenceSite]:
        return self.sites

    async def replace(self, member: Member, urls: list[str]) -> list[ReferenceSite]:
        plan = plan_reference_set(self.sites, urls, member.role)
        added = [
            ReferenceSite(uuid4(), url, position, ReferenceStatus.PENDING, None, None, uuid4())
            for position, url in plan.add
        ]
        self.sites = sorted([*plan.keep, *added], key=lambda site: site.position)
        return self.sites

    async def retry(self, member: Member, site_id: UUID) -> ReferenceSite:
        found = next((site for site in self.sites if site.id == site_id), None)
        site = check_retry(found, member.role)
        retried = replace(
            site, status=ReferenceStatus.PENDING, failure_reason=None, last_job_id=uuid4()
        )
        self.sites = [retried if s.id == site_id else s for s in self.sites]
        return retried


class FakeJobs:
    def __init__(self) -> None:
        self.jobs: dict[UUID, Job] = {}

    async def get(self, member: Member, job_id: UUID) -> Job | None:
        return self.jobs.get(job_id)


def build(role: MemberRole) -> tuple[TestClient, FakeReferences, FakeJobs]:
    references, jobs = FakeReferences(), FakeJobs()
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(router)
    app.include_router(jobs_router)
    app.state.references = references
    app.state.jobs = jobs
    actor = Member(uuid4(), BUSINESS, uuid4(), role, "user_actor", "org_A")
    app.dependency_overrides[current_member] = lambda: actor
    return TestClient(app), references, jobs


def test_zero_and_three_references_save() -> None:
    client, _, _ = build(MemberRole.EDITOR)
    assert client.put("/v1/brand/references", json={"urls": []}).json()["references"] == []
    urls = ["a.example.com", "b.example.com", "c.example.com"]
    body = client.put("/v1/brand/references", json={"urls": urls}).json()
    assert [site["url"] for site in body["references"]] == [
        "https://a.example.com/",
        "https://b.example.com/",
        "https://c.example.com/",
    ]
    assert all(site["status"] == "pending" and site["job_id"] for site in body["references"])
    assert body["max_references"] == 3 and body["can_edit"] is True


def test_a_fourth_reference_is_rejected_by_the_api() -> None:
    client, references, _ = build(MemberRole.OWNER)
    urls = ["a.example.com", "b.example.com", "c.example.com", "d.example.com"]
    response = client.put("/v1/brand/references", json={"urls": urls})
    assert response.status_code == 422
    assert response.json()["code"] == "invalid_input"
    assert references.sites == []


def test_a_private_address_reports_a_field_error() -> None:
    client, _, _ = build(MemberRole.OWNER)
    response = client.put("/v1/brand/references", json={"urls": ["ok.example.com", "10.1.1.1"]})
    assert response.status_code == 422
    assert response.json()["code"] == "invalid_url"
    assert "urls.1" in response.json()["field_errors"]


def test_a_viewer_reads_but_cannot_change_references() -> None:
    client, _, _ = build(MemberRole.VIEWER)
    assert client.get("/v1/brand/references").json()["can_edit"] is False
    response = client.put("/v1/brand/references", json={"urls": ["a.example.com"]})
    assert response.status_code == 403
    assert response.json()["code"] == "forbidden"


def test_retry_only_from_failed_and_unknown_ids_are_404() -> None:
    client, references, _ = build(MemberRole.EDITOR)
    client.put("/v1/brand/references", json={"urls": ["a.example.com"]})
    site = references.sites[0]

    assert client.post(f"/v1/brand/references/{site.id}/retry").status_code == 409
    references.sites = [
        replace(site, status=ReferenceStatus.FAILED, failure_reason=FailureReason.TIMEOUT)
    ]
    listed = client.get("/v1/brand/references").json()["references"][0]
    assert listed["failure_reason"] == "timeout"
    assert listed["failure_message"] == "The website took too long to respond."

    retried = client.post(f"/v1/brand/references/{site.id}/retry")
    assert retried.status_code == 200 and retried.json()["status"] == "pending"
    assert client.post(f"/v1/brand/references/{uuid4()}/retry").status_code == 404


def test_every_failure_reason_has_a_message_and_a_thin_page_asks_for_a_better_link() -> None:
    assert set(FAILURE_MESSAGES) == set(FailureReason)
    assert "more specific link" in FAILURE_MESSAGES[FailureReason.TOO_LITTLE_TEXT]


def test_job_status_is_read_and_another_business_job_is_404() -> None:
    client, _, jobs = build(MemberRole.VIEWER)
    job_id = uuid4()
    jobs.jobs[job_id] = Job(
        job_id, "brand.retrieve_reference", JobStatus.FAILED, 1, "Read competitor website",
        "The website could not be reached.", NOW, NOW,
    )
    body = client.get(f"/v1/jobs/{job_id}").json()
    assert body["status"] == "failed" and body["user_message"].startswith("The website")
    missing = client.get(f"/v1/jobs/{uuid4()}")
    assert missing.status_code == 404 and missing.json()["code"] == "not_found"
