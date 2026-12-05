"""CI-only target for the OWASP ZAP API scan (D18). Runs the real app, middleware, error
handling and validation behind a fixed Owner session, with no database, Redis or provider.
Data routes answer 503, so this scan covers routing, validation, headers and the error
envelope; the authenticated scan against seeded data is a P7 deliverable. Never import from
production code.

    uv run uvicorn tests.zap_app:app --port 8000
"""

from uuid import UUID

from adaura.adapters.tenancy import Member
from adaura.api.dependencies.auth import current_member
from adaura.api.main import create_app
from adaura.domain.identity.roles import MemberRole
from adaura.settings import ApiSettings

OWNER = Member(
    UUID("00000000-0000-4000-8000-000000000001"),
    UUID("00000000-0000-4000-8000-000000000002"),
    UUID("00000000-0000-4000-8000-000000000003"),
    MemberRole.OWNER,
    "user_zap",
    "org_zap",
)

app = create_app(ApiSettings(_env_file=None))  # type: ignore[call-arg]
app.dependency_overrides[current_member] = lambda: OWNER
