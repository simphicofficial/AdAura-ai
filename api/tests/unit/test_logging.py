"""JSON logs never carry credentials, signed URLs, provider keys or emails."""

import json
import logging

import pytest

from adaura.adapters.logging import MASK, JsonFormatter, redact, redact_text


@pytest.mark.parametrize(
    ("raw", "secret"),
    [
        ("Authorization: Bearer abc.def-ghi", "abc.def-ghi"),
        ("jwt eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.SflKxwRJSMeKKF2QT4", "eyJhbGciOiJIUzI1"),
        ("https://x.supabase.co/obj?token=s3cr3tvalue&w=1", "s3cr3tvalue"),
        ("key sk_test_abcdefghijklmnop", "sk_test_abcdefghijklmnop"),
        ("key re_" + "a1b2c3d4_" * 3, "a1b2c3d4"),
        ("postgresql://adaura_api:hunter22@db.example:5432/postgres", "hunter22"),
        ("rediss://default:p4ssw0rd@finer.upstash.io:6379", "p4ssw0rd"),
        ("owner owner@example.com invited", "owner@example.com"),
    ],
)
def test_secrets_in_text_are_masked(raw: str, secret: str) -> None:
    assert secret not in redact_text(raw)


def test_secret_looking_keys_are_masked_at_any_depth() -> None:
    value = redact({"headers": {"Cookie": "a=b"}, "items": [{"api_key": "x"}], "ok": 1})
    assert value == {"headers": {"Cookie": MASK}, "items": [{"api_key": MASK}], "ok": 1}


def test_the_formatter_writes_one_redacted_json_line() -> None:
    record = logging.makeLogRecord({
        "name": "adaura.test", "levelname": "INFO", "levelno": logging.INFO,
        "msg": "sent to %s", "args": ("owner@example.com",),
        "access_token": "tok", "job_id": "j1",
    })
    entry = json.loads(JsonFormatter("adaura-test").format(record))
    assert entry["service"] == "adaura-test"
    assert entry["message"] == "sent to [email]"
    assert entry["access_token"] == MASK and entry["job_id"] == "j1"


def test_exceptions_are_logged_by_type_with_a_redacted_stack() -> None:
    try:
        raise ValueError("password for postgresql://u:pw123456@h/db")
    except ValueError:
        import sys
        record = logging.makeLogRecord({"msg": "failed", "exc_info": sys.exc_info()})
    entry = json.loads(JsonFormatter("s").format(record))
    assert entry["error_type"] == "ValueError"
    assert "pw123456" not in entry["stack"]
