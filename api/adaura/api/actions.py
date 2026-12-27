"""How a studio action starts and reads, for every route that can begin one: the item actions
(``routes/studio.py``) and an accepted recommendation (``routes/reviews.py``).

``begin_action`` is the one place a start's refusals become HTTP answers, so an action begun
from a review is refused, priced and answered exactly like one begun from the item.
"""

from collections.abc import Awaitable, Callable
from uuid import UUID

import psycopg
from fastapi import Request
from pydantic import BaseModel

from adaura.adapters.quotes import PaidGate, PaidRefused
from adaura.adapters.studio import Started, StudioStore
from adaura.api.content import refused
from adaura.api.errors import ApiError
from adaura.api.paid import paid_gate, paid_refused
from adaura.domain.ai_models import AiJob
from adaura.domain.creative.generation import GenerationRefusal, GenerationRefused
from adaura.domain.creative.studio import Action, Work

# The model each paid work needs. The other works make no model call and never ask for a gate.
AI_JOBS = {Work.NEW_VISUAL: AiJob.VISUAL, Work.EDIT_VISUAL: AiJob.EDIT, Work.WRITE_COPY: AiJob.COPY}
Gate = Callable[[Work], PaidGate]


class ActionOut(BaseModel):
    operation_id: UUID
    # Follow it on the job list or the event stream.
    job_id: UUID
    action: Action
    # What the action means for this item: new_visual, edit_visual, write_copy, crop, overlay,
    # restore or edit_copy.
    work: Work
    # Held now and charged only when the new version is delivered. 0 for a free action.
    credits: int
    # What of the version it replaces the result will not carry: "overlay", "crop".
    dropped: list[str]


def studio_store(request: Request) -> StudioStore:
    store: StudioStore | None = getattr(request.app.state, "studio", None)
    if store is None:
        raise ApiError(503, "generation_unavailable", "Generation is not available right now.")
    return store


# The database's own rules, reached only by a race the campaign, set and item locks should
# prevent. Each reads as the refusal the member would have got a moment later.
_RACED: dict[str, GenerationRefusal] = {
    "AD006": "content_locked",
    "AD007": "forbidden",
    "23505": "item_in_progress",
    "23514": "stale_version",
}


async def begin_action(request: Request, action: Action, rate_version: int | None,
                       begin: Callable[[Gate], Awaitable[Started]]) -> ActionOut:
    """Run a start and answer it. ``begin`` gets the price gate to pass on: it is built for
    the work the action turns out to mean, and only a paid work uses it."""
    try:
        started = await begin(lambda work: paid_gate(request, rate_version, AI_JOBS[work]))
    except GenerationRefused as refusal:
        raise refused(refusal) from refusal
    except PaidRefused as refusal:
        raise paid_refused(refusal) from refusal
    except psycopg.errors.Error as error:
        code = _RACED.get(error.sqlstate or "")
        if code is None:
            raise
        raise refused(GenerationRefused(code)) from error
    return ActionOut(operation_id=started.operation_id, job_id=started.job_id, action=action,
                     work=started.work, credits=started.credits, dropped=list(started.dropped))
