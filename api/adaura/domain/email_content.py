"""What one email says, apart from how it looks (D56). Pure data.

Code that decides to send an email fills in ``EmailContent``; ``adapters/email/layout.py``
turns it into HTML and plain text. Every AdAura email uses this one shape, so a new kind of
email needs new words, not a new design. What must stay true:

* The words are for fashion businesses, not developers: name the thing and the next step, and
  never write "job", "task" or "not completed".
* ``reason`` says why this person gets the email, and names the business, because one person
  can belong to several.
"""

from dataclasses import dataclass
from datetime import date


@dataclass(frozen=True)
class Action:
    label: str
    url: str


@dataclass(frozen=True)
class DateItem:
    """One dated entry: a calendar tile, a title, short lines of detail and its own action."""

    on: date
    title: str
    details: tuple[str, ...]
    action: Action


@dataclass(frozen=True)
class EmailContent:
    subject: str
    preview: str  # the line an inbox shows after the subject
    eyebrow: str
    heading: str
    intro: str
    items: tuple[DateItem, ...]
    more: Action | None  # shown under the items, for example the whole calendar
    reason: str
