"""Durable job status for the active business (FR-119 to FR-121)."""

from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel

from adaura.adapters.jobs import JobStore
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.dependencies.guards import READS
from adaura.api.errors import ApiError
from adaura.domain.campaigns.jobs import JobStatus

router = APIRouter(prefix="/v1", tags=["jobs"])

CurrentMember = Annotated[Member, Depends(current_member)]


class JobResponse(BaseModel):
    id: UUID
    kind: str
    status: JobStatus
    attempt: int
    description: str
    user_message: str | None
    created_at: datetime
    finished_at: datetime | None


@router.get("/jobs/{job_id}", response_model=JobResponse, dependencies=READS)
async def get_job(request: Request, job_id: UUID, member: CurrentMember) -> JobResponse:
    store: JobStore | None = getattr(request.app.state, "jobs", None)
    if store is None:
        raise ApiError(503, "jobs_unavailable",
                       "Progress is not available right now. Try again in a moment.")
    job = await store.get(member, job_id)
    if job is None:
        # Another business's job looks exactly like one that does not exist.
        raise ApiError(404, "not_found", "That is no longer available.")
    return JobResponse(**vars(job))
