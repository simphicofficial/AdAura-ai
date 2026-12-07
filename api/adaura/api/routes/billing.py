"""The price of a paid action, shown before the click (D40). Reads only: nothing is held."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request

from adaura.adapters.quotes import QuoteStore
from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.dependencies.guards import READS
from adaura.api.errors import ApiError
from adaura.api.paid import QuoteOut, quote_out

router = APIRouter(prefix="/v1", tags=["billing"])

CurrentMember = Annotated[Member, Depends(current_member)]


@router.get("/billing/quote", response_model=QuoteOut, dependencies=READS)
async def get_quote(request: Request, member: CurrentMember,
                    operation: Literal["model.generate", "fitting.generate"]) -> QuoteOut:
    """What one operation costs now, the rate version to send with the request, and whether
    the business's available credits cover it."""
    store: QuoteStore | None = getattr(request.app.state, "quotes", None)
    if store is None:
        raise ApiError(503, "billing_unavailable", "Billing is not available right now.")
    return quote_out(await store.quote(member, operation))
