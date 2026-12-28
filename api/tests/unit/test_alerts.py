"""The alerts read log lines by their words. A line that is renamed in the code would silence its
alert without any error, so every word an alert waits for must still be written somewhere."""

import re
from pathlib import Path

import adaura

CODE = Path(adaura.__file__).parent
AZURE = CODE.parents[1] / "infra" / "azure"
MONITORING = AZURE / "terraform" / "monitoring.tf"


def alert_words() -> set[str]:
    text = MONITORING.read_text(encoding="utf-8")
    several = re.findall(r"has_any \(([^)]*)\)", text)
    single = re.findall(r'has "([^"]+)"', text)
    return {word for words in several for word in re.findall(r'"([^"]+)"', words)} | set(single)


def test_every_word_an_alert_waits_for_is_still_logged() -> None:
    writers = [*CODE.rglob("*.py"), *(AZURE / "vm").glob("*.sh")]
    source = "\n".join(file.read_text(encoding="utf-8") for file in writers)
    # The billing worker writes its outcome into the line: paddle_event_%s.
    written = {word for word in alert_words()
               if word in source or word.removeprefix("paddle_event_") in source}
    assert alert_words() - written == set()


def test_lost_work_and_failed_requests_reach_the_owner() -> None:
    assert {"work_lost", "http_request", "scheduler heartbeat"} <= alert_words()


def test_a_scheduler_that_keeps_failing_reaches_the_owner() -> None:
    """Its heartbeat goes on while it fails, and work that never left Postgres waits in no pool."""
    assert {"relay pass failed", "tick_failed"} <= alert_words()
