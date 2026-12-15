import hashlib
import hmac

import pytest

from adaura.adapters.webhook_signatures import SignatureInvalid, verify_paddle

SECRET = "pdl_ntfset_01test_secret"
BODY = b'{"event_id":"evt_01a","event_type":"transaction.completed"}'
# A fixed clock: parameters are built at import, long before a slow suite reaches the test.
NOW = 1_797_000_000


def header(body: bytes = BODY, ts: int | None = None, secret: str = SECRET,
           extra: str = "") -> str:
    stamp = str(NOW if ts is None else ts)
    digest = hmac.new(secret.encode(), f"{stamp}:".encode() + body, hashlib.sha256).hexdigest()
    return f"ts={stamp};h1={digest}{extra}"


def test_a_correct_signature_passes() -> None:
    verify_paddle(SECRET, BODY, header(), now=NOW)


def test_any_matching_h1_passes_during_secret_rotation() -> None:
    old = header(secret="old_secret").split(";h1=")[1]
    verify_paddle(SECRET, BODY, header() + f";h1={old}", now=NOW)
    verify_paddle(SECRET, BODY, f"{header(secret='old_secret')};h1=" +
                  header().split(";h1=")[1], now=NOW)


@pytest.mark.parametrize("bad", [
    None, "", "garbage", "ts=;h1=", "ts=abc;h1=00", "h1=00",
    header(secret="wrong"),
    header(body=BODY + b" "),
    header(ts=NOW - 301),
    header(ts=NOW + 301),
])
def test_anything_else_is_refused(bad: str | None) -> None:
    with pytest.raises(SignatureInvalid):
        verify_paddle(SECRET, BODY, bad, now=NOW)


def test_the_window_allows_a_cold_start() -> None:
    verify_paddle(SECRET, BODY, header(ts=NOW - 120), now=NOW)
