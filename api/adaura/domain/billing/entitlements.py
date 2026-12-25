"""What a business may do under its plan (FR-128, FR-136 to FR-138)."""

from dataclasses import dataclass
from enum import StrEnum


class WriteMode(StrEnum):
    FULL = "full"
    READ_ONLY = "read_only"


class EntitlementSource(StrEnum):
    OVERRIDE = "test_override"
    SUBSCRIPTION = "subscription"
    NONE = "none"


class SlotKind(StrEnum):
    CAMPAIGN = "campaign"
    ACCOUNT = "account"


@dataclass(frozen=True)
class Entitlement:
    plan_code: str | None
    plan_name: str | None
    campaign_slots: int
    connected_accounts: int
    write_mode: WriteMode
    source: EntitlementSource

    @property
    def writable(self) -> bool:
        return self.write_mode is WriteMode.FULL


NO_PLAN = Entitlement(None, None, 0, 0, WriteMode.FULL, EntitlementSource.NONE)


@dataclass(frozen=True)
class Usage:
    entitlement: Entitlement
    campaign_slots_used: int
    connected_accounts_used: int
    monthly_credits: int
    top_up_credits: int
    # Every monthly credit this month was given; the share used is measured against it.
    monthly_granted: int

    def free(self, kind: SlotKind) -> int:
        if kind is SlotKind.CAMPAIGN:
            return max(self.entitlement.campaign_slots - self.campaign_slots_used, 0)
        return max(self.entitlement.connected_accounts - self.connected_accounts_used, 0)
