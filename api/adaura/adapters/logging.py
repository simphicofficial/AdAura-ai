"""Structured JSON logs with redaction (TECHNICAL-PLAN observability).

Every record becomes one JSON line with the service name, logger, level, message and any
safe ``extra`` fields, plus the active trace and span IDs when OpenTelemetry is running.
Values that look like credentials are masked before they are written: bearer tokens, JWTs,
signed-URL query strings, provider keys, emails and anything under a secret-looking key.
"""

import json
import logging
import re
import sys
from datetime import UTC, datetime
from typing import Any

MASK = "[redacted]"
SECRET_KEYS = re.compile(
    r"(authorization|token|secret|password|passwd|api[_-]?key|signature|cookie|session|"
    r"credential|dsn|private[_-]?key|prompt)",
    re.IGNORECASE,
)
PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"(?i)bearer\s+[a-z0-9._~+/=-]+"), "Bearer " + MASK),
    (re.compile(r"eyJ[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{8,}"), MASK),
    (re.compile(r"(?i)([?&](?:token|signature|sig|x-amz-signature|access_token|code)=)[^&\s]+"),
     r"\1" + MASK),
    (re.compile(r"(?i)\b(sk|pk|rk|whsec|pri|pdl)_(live|test|sandbox)?_?[a-z0-9]{12,}"), MASK),
    # Resend API keys. The digit keeps ordinary names that start with re_ readable.
    (re.compile(r"\bre_(?=[\w-]*\d)[\w-]{16,}"), MASK),
    (re.compile(r"(?i)(postgres(?:ql)?|rediss?)://[^\s:@/]+:[^\s@/]+@"), r"\1://" + MASK + "@"),
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"), "[email]"),
)
_STANDARD = set(vars(logging.makeLogRecord({})).keys()) | {"message", "asctime"}


def redact_text(value: str) -> str:
    for pattern, replacement in PATTERNS:
        value = pattern.sub(replacement, value)
    return value


def redact(value: Any, key: str | None = None) -> Any:
    if key is not None and SECRET_KEYS.search(key):
        return MASK
    if isinstance(value, str):
        return redact_text(value)
    if isinstance(value, dict):
        return {k: redact(v, str(k)) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [redact(v) for v in value]
    return value


class JsonFormatter(logging.Formatter):
    def __init__(self, service: str) -> None:
        super().__init__()
        self._service = service

    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, Any] = {
            "time": datetime.fromtimestamp(record.created, UTC).isoformat(),
            "level": record.levelname,
            "service": self._service,
            "logger": record.name,
            "message": redact_text(record.getMessage()),
        }
        for name, value in vars(record).items():
            if name not in _STANDARD and not name.startswith("_"):
                entry[name] = redact(value, name)
        trace = _trace_ids()
        if trace:
            entry.update(trace)
        if record.exc_info and record.exc_info[0] is not None:
            # Type only: exception text can carry SQL parameters or provider payloads.
            entry["error_type"] = record.exc_info[0].__name__
            entry["stack"] = redact_text(self.formatException(record.exc_info))
        return json.dumps(entry, default=str)


def _trace_ids() -> dict[str, str]:
    try:
        from opentelemetry import trace
    except ImportError:  # pragma: no cover
        return {}
    context = trace.get_current_span().get_span_context()
    if not context.is_valid:
        return {}
    return {"trace_id": f"{context.trace_id:032x}", "span_id": f"{context.span_id:016x}"}


def configure_logging(service: str, level: int = logging.INFO) -> None:
    """Install one JSON handler on stderr in place of plain console handlers. Safe to call more
    than once; handlers of other kinds (test capture, exporters) are kept."""
    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(JsonFormatter(service))
    root = logging.getLogger()
    root.handlers[:] = [h for h in root.handlers if type(h) is not logging.StreamHandler]
    root.addHandler(handler)
    root.setLevel(level)
    for noisy in ("httpx", "httpx2", "httpcore", "hpack"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
