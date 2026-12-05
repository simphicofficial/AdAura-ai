"""What a person is told when their background work ends (FR-126). Pure."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Notice:
    kind: str
    title: str
    body: str | None


def outcome_notice(status: str, description: str, user_message: str | None) -> Notice | None:
    """A notice for a finished job; None for any state that is not an outcome."""
    if status == "succeeded":
        return Notice("job.succeeded", f"{description}: done", user_message)
    if status == "failed":
        return Notice(
            "job.failed",
            f"{description}: not completed",
            user_message or "The task could not be completed.",
        )
    return None
