"""What a person is told when their background work ends (FR-126). Pure.

Customers are not technical: a title names the thing, never our words for the work behind it
("job", "task", "not completed"). ``tests/unit/test_notices.py`` fails when a new kind of work
has no words here."""

from dataclasses import dataclass
from typing import NamedTuple


@dataclass(frozen=True)
class Notice:
    kind: str
    title: str
    body: str | None


class Titles(NamedTuple):
    done: str
    failed: str


# By the kind of work, as the adapters save it.
TITLES: dict[str, Titles] = {
    "assets.validate_upload": Titles(
        "Your photo is ready to use", "Your photo could not be used"),
    "brand.retrieve_reference": Titles(
        "We read the website you added", "We could not read the website you added"),
    "planning.generate": Titles(
        "Your campaign plan is ready", "Your campaign plan could not be made"),
    "planning.resume": Titles(
        "Your campaign plan was updated", "Your campaign plan could not be updated"),
    "creative.generate_model": Titles(
        "Your model is ready", "Your model could not be made"),
    "creative.generate_fitting": Titles(
        "Your product is ready on the model", "Your product could not be put on the model"),
    "creative.generate_set": Titles(
        "Your ad images and texts are ready", "Your ad images and texts could not be made"),
    "creative.item_action": Titles(
        "Your change is ready", "Your change could not be made"),
    "creative.review": Titles(
        "Your ad content was reviewed", "Your ad content could not be reviewed"),
}
OTHER = Titles("Your work is ready", "Something could not be finished")
TRY_AGAIN = "Please try again."


def outcome_notice(work: str, status: str, reason: str | None) -> Notice | None:
    """A notice for work that ended; None for any state that is not an outcome."""
    titles = TITLES.get(work, OTHER)
    if status == "succeeded":
        return Notice("job.succeeded", titles.done, reason)
    if status == "failed":
        return Notice("job.failed", titles.failed, reason or TRY_AGAIN)
    return None
