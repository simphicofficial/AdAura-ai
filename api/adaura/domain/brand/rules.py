"""Save, skip and finish rules for the brand profile (FR-016, FR-017, FR-019). Pure: no I/O."""

from dataclasses import dataclass, replace
from typing import Any, Literal

from adaura.domain.brand.profile import (
    FIELD_NAMES,
    BrandFields,
    BrandState,
    SetupState,
    missing_fields,
)
from adaura.domain.identity.roles import Capability, MemberRole, can

SaveAction = Literal["save", "skip", "finish"]
RefusalCode = Literal["forbidden", "stale_revision", "incomplete"]


class BrandRefused(Exception):
    def __init__(self, code: RefusalCode, missing: list[str] | None = None) -> None:
        super().__init__(code)
        self.code: RefusalCode = code
        self.missing: list[str] = missing or []


@dataclass(frozen=True)
class SavePlan:
    fields: BrandFields
    setup_state: SetupState
    return_step: int | None
    content_changed: bool


def _blank_to_none(value: Any) -> Any:
    return None if isinstance(value, str) and not value.strip() else value


def merge(current: BrandFields, changes: dict[str, Any]) -> BrandFields:
    """Apply a partial update. Absent keys keep their value; a blank value clears it."""
    known = {name: _blank_to_none(value) for name, value in changes.items() if name in FIELD_NAMES}
    return replace(current, **known)


def plan_save(
    current: BrandState,
    changes: dict[str, Any],
    action: SaveAction,
    expected_revision: int,
    return_step: int | None,
    role: MemberRole,
) -> SavePlan:
    """Decide the next stored state, or raise ``BrandRefused``. Checks run before any write."""
    if not can(role, Capability.EDIT_BRAND_AND_DRAFTS):
        raise BrandRefused("forbidden")
    if expected_revision != current.revision:
        raise BrandRefused("stale_revision")

    merged = merge(current.fields, changes)
    missing = missing_fields(merged)
    complete = current.setup_state is SetupState.COMPLETE

    # Finishing needs every FR-017 field. An already complete profile must stay complete,
    # so a later edit cannot clear a required value that campaigns depend on.
    if (action == "finish" or complete) and missing:
        raise BrandRefused("incomplete", missing)

    if action == "finish" or complete:
        state, step = SetupState.COMPLETE, None
    elif action == "skip":
        state, step = SetupState.DEFERRED, return_step or current.return_step or 1
    else:
        state, step = current.setup_state, current.return_step

    return SavePlan(merged, state, step, content_changed=merged != current.fields)
