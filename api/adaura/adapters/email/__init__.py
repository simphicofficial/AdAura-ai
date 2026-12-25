"""Email through a replaceable service (D53). ``base.py`` is the contract, ``local.py`` the
senders that reach nobody.

To add a service: write its sender in one new file here, add a line to ``make_email_sender``,
add its name and key to ``settings.py``, and add it to ``SERVICES`` in
``tests/unit/test_email_adapters.py``, whose shared tests it must pass. The code that sends
email does not change. DATA-AND-API.md has the full recipe."""

from adaura.adapters.email.base import EmailError, EmailMessage, EmailReceipt, EmailSender
from adaura.adapters.email.local import FixtureSender, UnavailableSender
from adaura.adapters.email.resend import ResendSender

__all__ = ["EmailError", "EmailMessage", "EmailReceipt", "EmailSender", "make_email_sender"]


def make_email_sender(provider: str, api_key: str | None, sender: str | None) -> EmailSender:
    """The sender the settings choose. ``sender`` is the From address."""
    if provider == "fixture":
        return FixtureSender()
    if provider == "resend" and api_key and sender:
        return ResendSender(api_key, sender)
    return UnavailableSender()
