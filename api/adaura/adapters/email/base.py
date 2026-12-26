"""The email contract (D53): what AdAura needs from any email service, and nothing more.

The rest of AdAura uses only these types, so changing the service never changes the code that
sends. What must stay true:

* Only what every service offers belongs here. A feature of one service (its templates,
  contact lists or scheduling) would tie AdAura to it.
* One recipient per email, so people never see each other's addresses.
* The same ``key`` never sends twice, and is never reused for different content. A retry sends
  exactly the same message again. How long a service remembers a key differs (Resend: 24
  hours), so a caller that may retry later keeps its own record of what was sent.
* One attempt per call. The job system does the retrying, from ``failure`` and ``retry_after``.
* A receipt means the service accepted the email, not that it was delivered.
* An error never carries the address, the content or the API key.
"""

import re
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Protocol

from adaura.domain.campaigns.jobs import FailureClass

UNAVAILABLE = "email_unavailable"
RATE_LIMITED = "email_rate_limited"
QUOTA_EXHAUSTED = "email_quota_exhausted"
MISCONFIGURED = "email_misconfigured"
KEY_REUSED = "email_key_reused"
REFUSED = "email_refused"
OFF = "email_off"
# For a service that cannot recognise a repeated key: after a lost answer nobody knows whether
# the email went out, so it must not be sent again blindly. Resend never needs it.
OUTCOME_UNKNOWN = "email_outcome_unknown"

FAILURES = {
    UNAVAILABLE: FailureClass.TRANSIENT,
    RATE_LIMITED: FailureClass.RATE_LIMITED,
    QUOTA_EXHAUSTED: FailureClass.RATE_LIMITED,
    MISCONFIGURED: FailureClass.INVALID_INPUT,
    KEY_REUSED: FailureClass.INVALID_INPUT,
    REFUSED: FailureClass.INVALID_INPUT,
    OFF: FailureClass.INVALID_INPUT,
    OUTCOME_UNKNOWN: FailureClass.AMBIGUOUS_EXTERNAL,
}

MAX_ADDRESS = 254
_ADDRESS = re.compile(r"[^\s@<>,;:\"()]+@[^\s@<>,;:\"()]+\.[^\s@<>,;:\"()]+")
_KEY = re.compile(r"[!-~]{1,256}")
_KIND = re.compile(r"[A-Za-z0-9_-]{1,64}")
_URL = re.compile(r"https://[!-;=?-~]{1,2000}")


class EmailError(Exception):
    """An email the service did not accept. ``code`` is one of ``FAILURES`` and decides how the
    job handles it. ``detail`` is the service's own short error name, safe to log."""

    def __init__(self, code: str, retry_after: timedelta | None = None,
                 detail: str | None = None) -> None:
        super().__init__(f"{code} ({detail})" if detail else code)
        self.code = code
        self.failure = FAILURES[code]
        self.retry_after = retry_after
        self.detail = detail


@dataclass(frozen=True)
class EmailMessage:
    """One email to one person. ``key`` names this email, for example
    ``occasions/<delivery id>``. ``kind`` groups emails of one sort in the service's
    reports; letters, digits, ``_`` and ``-`` only. ``reference`` is our own ID, which the
    service returns in its delivery reports. ``unsubscribe_url`` accepts a POST and turns these
    emails off without a visit (RFC 8058); mail programs show it as their own button."""

    to: str = field(repr=False)
    subject: str = field(repr=False)
    text: str = field(repr=False)
    kind: str
    key: str
    html: str | None = field(default=None, repr=False)
    reference: str | None = None
    unsubscribe_url: str | None = field(default=None, repr=False)

    def __post_init__(self) -> None:
        if not _KEY.fullmatch(self.key):
            raise ValueError("An email key is 1 to 256 visible ASCII characters.")
        if not _KIND.fullmatch(self.kind):
            raise ValueError("An email kind is 1 to 64 letters, digits, _ or -.")
        if self.reference is not None and not _KIND.fullmatch(self.reference):
            raise ValueError("An email reference is 1 to 64 letters, digits, _ or -.")
        if self.unsubscribe_url is not None and not _URL.fullmatch(self.unsubscribe_url):
            raise ValueError("An unsubscribe link is one https address.")
        # A line break could add headers, and a comma a second recipient.
        if len(self.to) > MAX_ADDRESS or not _ADDRESS.fullmatch(self.to):
            raise EmailError(REFUSED, detail="recipient")
        if not self.subject.strip() or len(self.subject.splitlines()) != 1:
            raise EmailError(REFUSED, detail="subject")
        if not self.text.strip():
            raise EmailError(REFUSED, detail="text")


@dataclass(frozen=True)
class EmailReceipt:
    """The service accepted the email. ``message_id`` matches later delivery reports to it."""

    provider: str
    message_id: str


class EmailSender(Protocol):
    provider: str

    async def send(self, message: EmailMessage) -> EmailReceipt:
        """Hand one email to the service, once. Raises ``EmailError`` when not accepted."""
        ...

    async def aclose(self) -> None: ...
