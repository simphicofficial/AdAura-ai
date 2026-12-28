"""What a member reads when their background work ends (FR-126) and when something fails.
Customers are not technical, so the words name the thing and what to do next, never how AdAura
works inside. "Model" alone always means the person who wears the clothes."""

import ast
import re
from pathlib import Path

import pytest

import adaura
from adaura.adapters.ai import planner
from adaura.domain.brand import references
from adaura.domain.campaigns.notifications import TITLES, outcome_notice
from adaura.domain.creative import assets, generation, models, review_queue
from adaura.workers import runtime

INTERNAL_WORDS = re.compile(
    r"\b(jobs?|tasks?|workers?|queues?|attempts?|operations?|servers?|configured|completed|"
    r"read-only|generation|unreadable|model's|(image|text|copy) model)\b", re.I)
SENTENCES = {
    "notices": [*(title for pair in TITLES.values() for title in pair),
                runtime.UNEXPECTED_MESSAGE, runtime.GAVE_UP_MESSAGE],
    "planning": planner.MESSAGES.values(),
    "websites": references.FAILURE_MESSAGES.values(),
    "photos": assets.REJECTION_MESSAGES.values(),
    "ad content": generation.FAILURE_MESSAGES.values(),
    "models": models.FAILURE_MESSAGES.values(),
    "reviews": review_queue.REVIEW_MESSAGES.values(),
}


def job_kinds() -> set[str]:
    """Every kind of work the adapters save, read from their constants."""
    found = set()
    for file in Path(adaura.__file__).parent.joinpath("adapters").glob("*.py"):
        for node in ast.parse(file.read_text(encoding="utf-8")).body:
            if (isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name)
                    and re.fullmatch(r"KIND_[A-Z]+|[A-Z]+_KIND", node.targets[0].id)
                    and node.targets[0].id != "NOTICE_KIND"):
                found.add(ast.literal_eval(node.value))
    return found


def test_every_kind_of_work_has_its_own_words() -> None:
    assert len(job_kinds()) >= 9
    assert set(TITLES) == job_kinds()


@pytest.mark.parametrize("place", SENTENCES)
def test_no_sentence_for_a_customer_uses_our_internal_words(place: str) -> None:
    assert [text for text in SENTENCES[place] if INTERNAL_WORDS.search(text)] == []


@pytest.mark.parametrize("kind", [*sorted(TITLES), "something.new"])
def test_a_failure_says_what_to_do_and_a_success_only_what_is_ready(kind: str) -> None:
    done, failed = (outcome_notice(kind, status, None) for status in ("succeeded", "failed"))
    assert done is not None and done.kind == "job.succeeded" and done.body is None
    assert failed is not None and failed.kind == "job.failed" and failed.body
    assert not INTERNAL_WORDS.search(f"{done.title} {failed.title} {failed.body}")


def test_a_notice_carries_the_reason_when_there_is_one() -> None:
    notice = outcome_notice("assets.validate_upload", "failed", "The photo is too small.")
    assert notice is not None and notice.body == "The photo is too small."
    assert notice.title == "Your photo could not be used"


@pytest.mark.parametrize("status", ["queued", "running", "retrying"])
def test_work_that_has_not_ended_gives_no_notice(status: str) -> None:
    assert outcome_notice("planning.generate", status, None) is None
