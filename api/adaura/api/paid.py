"""What paid generation routes share: the gate a request brings, and how a refusal reads.

The order of the checks is fixed in ``adapters/quotes.py``. Here each refusal becomes one HTTP
answer:

- 429 ``ai_budget_reached`` with ``Retry-After`` and ``resets_at``: this business's daily cap.
- 503 ``ai_paused`` with ``Retry-After``: the platform's daily cap.
- 503 ``generation_unavailable``: the AI provider is switched off.
- 409 ``quote_changed`` with the current ``quote``: the rate moved since the price was shown.
- 402 ``insufficient_credits`` with ``required`` and ``available``. For a set of visuals it
  also carries ``max_affordable_target``, so a smaller set can be offered.
"""

from typing import Any

from fastapi import Request
from pydantic import BaseModel

from adaura.adapters.quotes import PaidGate, PaidRefused, Quote, SetGate, SetQuote
from adaura.api.errors import ApiError

UNAVAILABLE = "Generation is not available right now."


class QuoteOut(BaseModel):
    operation: str
    credits: int
    rate_version: int
    available: int
    affordable: bool


def quote_out(quote: Quote) -> QuoteOut:
    return QuoteOut(operation=quote.operation, credits=quote.credits,
                    rate_version=quote.rate_version, available=quote.available,
                    affordable=quote.affordable)


class QuoteLineOut(BaseModel):
    operation: str
    units: int
    unit_credits: int
    credits: int
    rate_version: int


class SetQuoteOut(BaseModel):
    target_visuals: int
    lines: list[QuoteLineOut]
    credits: int
    available: int
    affordable: bool
    # The largest number of visuals the balance covers; 0 when it covers none.
    max_affordable_target: int
    # Send it back with the request: a changed rate is then refused, not charged.
    quote_token: str


def set_quote_out(quote: SetQuote) -> SetQuoteOut:
    return SetQuoteOut(
        target_visuals=quote.target_visuals,
        lines=[QuoteLineOut(operation=line.operation, units=line.units,
                            unit_credits=line.unit_credits, credits=line.credits,
                            rate_version=line.rate_version) for line in quote.lines],
        credits=quote.credits, available=quote.available, affordable=quote.affordable,
        max_affordable_target=quote.max_affordable_target, quote_token=quote.token)


def set_gate(request: Request, quote_token: str | None) -> SetGate:
    """A set needs both models: pictures from the image provider and text from the other."""
    caps = getattr(request.app.state, "ai_caps", None)
    if caps is None:
        raise ApiError(503, "generation_unavailable", UNAVAILABLE)
    state = request.app.state
    on = (bool(getattr(state, "image_generation_on", False))
          and bool(getattr(state, "text_generation_on", False)))
    return SetGate(caps, on, quote_token)


def paid_gate(request: Request, rate_version: int | None, *, text: bool = False) -> PaidGate:
    """The caps and the provider switch come from the server's settings, never the request.
    ``text`` is for work the text model does; a picture needs the image provider."""
    caps = getattr(request.app.state, "ai_caps", None)
    if caps is None:
        raise ApiError(503, "generation_unavailable", UNAVAILABLE)
    switch = "text_generation_on" if text else "image_generation_on"
    return PaidGate(caps, bool(getattr(request.app.state, switch, False)), rate_version)


def paid_refused(refusal: PaidRefused) -> ApiError:
    if refusal.code == "ai_budget_reached":
        extra: dict[str, Any] = {
            "resets_at": refusal.resets_at.isoformat() if refusal.resets_at else None}
        return ApiError(429, refusal.code,
                        "Today's AI limit for this business was reached. Try again tomorrow.",
                        {"Retry-After": str(refusal.retry_after)}, extra)
    if refusal.code == "ai_paused":
        return ApiError(503, refusal.code, "Generation is paused for today.",
                        {"Retry-After": str(refusal.retry_after)})
    if refusal.code == "generation_unavailable":
        return ApiError(503, refusal.code, UNAVAILABLE)
    if refusal.set_quote is not None:
        priced = refusal.set_quote
        if refusal.code == "quote_changed":
            return ApiError(409, refusal.code,
                            "The price changed since it was shown. Check the new price.",
                            extra={"quote": set_quote_out(priced).model_dump()})
        return ApiError(402, refusal.code,
                        "There are not enough credits for this. Add credits to continue.",
                        extra={"required": priced.credits, "available": priced.available,
                               "max_affordable_target": priced.max_affordable_target})
    assert refusal.quote is not None
    if refusal.code == "quote_changed":
        return ApiError(409, refusal.code,
                        "The price changed since it was shown. Check the new price.",
                        extra={"quote": quote_out(refusal.quote).model_dump()})
    return ApiError(402, refusal.code,
                    "There are not enough credits for this. Add credits to continue.",
                    extra={"required": refusal.quote.credits,
                           "available": refusal.quote.available})
