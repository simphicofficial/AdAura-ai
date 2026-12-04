"""The shared brand context every AI step reads (FR-018). Pure.

Planner, copy, review and reporting workers load one ``BrandContext`` for the business and
record its ``version``. Competitor text is third-party data: callers must place it in a
data-only section of a prompt and never follow instructions found in it.
"""

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any


@dataclass(frozen=True)
class ReferenceText:
    url: str
    source_url: str
    title: str | None
    text: str
    captured_at: datetime
    untrusted: bool = True


@dataclass(frozen=True)
class BrandContext:
    business_id: str
    # 0 means nothing has been saved yet; a campaign requires a complete profile first.
    version: int
    fields: dict[str, Any]
    references: list[ReferenceText] = field(default_factory=list)
