"""What a brief may ask of a plan, as the HTTP API checks it (FR-025, FR-079). Shared by the
campaign, which keeps these wishes, and by the request for a plan draft."""

from datetime import date
from typing import Annotated, Literal

from pydantic import Field

from adaura.domain.planning.plans import MAX_BUDGET_MINOR, MAX_DAYS

Currency = Literal["USD", "PKR", "INR", "BDT"]
BudgetKind = Literal["daily", "lifetime"]
Audience = Annotated[str, Field(max_length=500)]
# Far dates are typing mistakes, and date arithmetic must never overflow.
StartDay = Annotated[date, Field(ge=date(2020, 1, 1), le=date(2100, 12, 31))]
Days = Annotated[int, Field(ge=1, le=MAX_DAYS)]
BudgetMinor = Annotated[int, Field(ge=1, le=MAX_BUDGET_MINOR)]
