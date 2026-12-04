# P1a · Identity and tenancy (Clerk Organizations → FastAPI → Supabase) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person can sign up or sign in with Clerk, create or select a business (Clerk Organization), switch between businesses and sign out. Every FastAPI request is authorized against the verified Clerk session and the local business, role and RLS context, which FR-001 to FR-005 require.

**Architecture:** Next.js (`client/`) uses `@clerk/nextjs` for sign-in, organization selection and the session. Server components call FastAPI with the Clerk session token as a bearer. FastAPI (`api/`) verifies the token offline against Clerk's signing key. It resolves `sub` + `o.id` to local `users`/`businesses`/`memberships` through the existing `adaura.resolve_member` function. It maps the role fail-closed and runs tenant queries inside a transaction that sets `adaura.business_id`/`adaura.user_id`. Signed Clerk webhooks are written to `adaura.inbox_events` and projected idempotently by the existing `adaura.project_clerk_*` functions. A late webhook is covered by a server-side Clerk lookup on first use.

**Tech Stack:** Next.js 16.4.6, React 19.3, `@clerk/nextjs`, `@clerk/testing` and Playwright 1.65 in the client. In the API: FastAPI, psycopg 3 pool, `pyjwt[crypto]`, `svix`, `clerk-backend-api` and httpx. Supabase Cloud project `AdAura` (`xsroxlmxuunbwryzvmur`, us-west-2, Postgres 17).

**Spec:** [PRD](../../agent/PRD.md) (people, business boundary and permissions) · [Requirements FR-001–005](../../agent/REQUIREMENTS-TRACEABILITY.md) · [Data and API: identity and tenant isolation](../../agent/DATA-AND-API.md) · [UI contract `01-authentication`](../../agent/UI-CONTRACT.md) · [Technical plan P1](../../agent/TECHNICAL-PLAN.md) · [Design theme](../../../design.md) · prototype screen `Adaura-Design-Prototype/screens/01-authentication.png`

## Where this sits

The progress tracker lists the **rest of P0** as the next slice, and P1 (identity, tenancy, quota) follows it. The first feature module is therefore **4.1 Authentication and account setup (FR-001–006)**. Brand onboarding (FR-016–019) is P2 and needs P1's tenant context, so it gets its own plan after this one. P1 is split into three plans that each ship working software:

Each plan lands in the domain package that owns it under **D12** (architecture v3 module layout):

| Plan | Scope | Owning packages (D12) | Status |
| --- | --- | --- | --- |
| **P1a (this plan)** | Closes the P0 database gates. Clerk auth, organizations, role mapping, tenant resolution, RLS context, Clerk webhook projection, `/v1/me` and `/v1/members`, plus the Next.js sign-in and business-switching shell. FR-001–005. | `api/adaura/domain/identity` (M1), `api/adaura/api`, `client/src/features/identity` | Ready |
| P1b | Outbox relay, jobs, progress events, SSE replay and notifications. FR-119–126 foundations. Taskiq + Redis pools `interactive`/`publish`/`batch` (D11). | `domain/campaigns` (M9). SSE stays in the API layer. The outbox relay runs in the scheduler process. | Next |
| P1c | Catalog fixtures, slots, credit reserve/settle, read-only checks. FR-128–138 foundations. | `domain/billing` (M10) | After P1b |
| P2a | Guided onboarding and brand profile. FR-016–019. | `domain/brand` (M2), `client/src/features/brand` | After P1a, can run alongside P1b |

FR-006 (connection dashboard) needs Meta connections, which D12 places in `domain/identity`, and it moves to P4. This plan only shows the empty "No Meta ad accounts connected" state on the shell. Phase 1 publishes to **Facebook Feed only** (D1, revised 4 December 2026), so nothing in this slice mentions Instagram.

## Findings that shape this plan (4 December 2026, revised after PR #1)

- **Git:** `main` = `origin/main` = `bddcf75`, which is PR #1 "Record owner decisions: Facebook Feed only, GCP, Taskiq, module layout". It changes docs and domain package docstrings and adds empty `domain/campaigns` and `client/src/features/campaigns`. It has no migrations, routes or identity-rule changes. FR-001–005 and the PRD role table are unchanged.
- **Hosting (D10, revised):** the API, the worker pools and the scheduler run on **Google Cloud** (Cloud Run for the API, always-on CPU for workers). No Google Cloud configuration exists yet. Next.js stays on Vercel with root `client/`.
- **Schema drift:** The Supabase project `AdAura` is the designated Supabase Cloud test project. PROGRESS still lists "select the Supabase Cloud test project" as open, and Task 11 closes that item. The project already has four applied migrations, all created this morning through the Supabase connector under the owner's account. They are `20261204082013 foundation_smoke_results`, `20261204082053 tenancy_foundation`, `20261204082129 runtime_foundation` and `20261204082203 billing_foundation`. **Only the smoke migration is in Git, under a different version (`20261201201937`).** The cloud holds 20 RLS-enabled tables in schema `adaura` and helper functions. `progress_streams` has RLS enabled and 0 policies. Task 1 brings this SQL into source control before any code depends on it.
- **Runtime roles:** `adaura_api` and `adaura_worker` exist with `rolcanlogin = false` and `rolbypassrls = false`. They need login credentials before the API can connect (Task 2).
- **Vercel:** No project is linked to `simphicofficial/AdAura-ai`.
- **Inbox ownership:** the applied `runtime_foundation` migration assigns `inbox_events`, outbox, jobs and notifications to the M9 campaign core (`domain/campaigns`), which matches D12. In P1a the Clerk route writes the inbox row inline and `domain/identity` owns only the projection. P1b moves the generic inbox write into `domain/campaigns` when Paddle needs it.
- **Connectors:** Supabase, Vercel, Clerk and Context7 are connected. Context7 library IDs: `/clerk/clerk-docs`, `/clerk/javascript`, `/clerk/clerk-sdk-python`. Items still marked ⚠ (package versions, `@clerk/testing` helpers, the Python backend SDK membership call) were not yet verified. Check each with Context7 at the start of its task and remove the marker.
- **Clerk application `AdAura`** (`app_3N04TT6lzoEBsNaPHRIPJ5NHTQP`) has a development instance only (`ins_3N04TWZglxMYmYTT6Oh7fpDtj43`). Instance config read on 4 December 2026:
  - Organizations are on and `force_organization_selection` is on.
  - **`creator_role` is `org:admin`.** Only the default role set exists.
  - Email is required at sign-up. Password is on and required (minimum 15 characters, HIBP check). Email codes are also offered for sign-in.
  - Google sign-in is on with shared development credentials.
  - Organization slugs are off. Members per organization: 5 max.
  - Session maximum lifetime is 7 days with no idle timeout.
  - The webhook configuration is not visible through the connector.
- **Confirmed from Clerk docs (Context7, 4 December 2026):**
  - Session token v2 carries `sub`, `sid`, `iss`, `exp`, `nbf`, `iat`, `azp` (omitted when `Origin` is empty), `v: 2` and `sts`. The active organization is in `o: {id, rol, slg, per, fpm}`, and **`rol` has no `org:` prefix** (for example `"owner"`).
  - When organization selection is forced, a session without a chosen organization has **`sts: "pending"`** (the `choose-organization` session task). Next.js `auth()` treats pending sessions as signed out by default (`treatPendingAsSignedOut: true`).
  - Next.js uses `clerkMiddleware()` from `@clerk/nextjs/server` in **`proxy.ts`**. Every route is public until protected.

Existing schema contract this plan consumes (read from the cloud project):

```text
adaura.users(id, clerk_user_id!, email, display_name, provider_updated_at!, deleted_at, ...)
adaura.businesses(id, clerk_org_id!, name!, provider_updated_at!, deleted_at, revision!, ...)
adaura.memberships(id, business_id!, user_id!, clerk_membership_id, role member_role!, state membership_state!, provider_updated_at!, revision!, ...)
adaura.inbox_events(id, provider webhook_provider!, provider_event_id!, event_type!, occurred_at, payload jsonb!, business_id, received_at!, processed_at, attempts!, last_error)
enum member_role = owner|editor|viewer ; membership_state = active|removed ; webhook_provider = clerk|paddle|meta
adaura.resolve_member(p_clerk_user_id text, p_clerk_org_id text) -> table(user_id, business_id, membership_id, role)   SECURITY DEFINER
adaura.project_clerk_user(p_clerk_user_id, p_email, p_display_name, p_provider_updated_at, p_deleted) -> uuid
adaura.project_clerk_organization(p_clerk_org_id, p_name, p_provider_updated_at, p_deleted) -> uuid
adaura.project_clerk_membership(p_clerk_membership_id, p_clerk_org_id, p_clerk_user_id, p_role member_role, p_provider_updated_at, p_deleted) -> uuid
adaura.current_business_id() / current_user_id() read set_config('adaura.business_id'|'adaura.user_id', ..., true)
trigger adaura.protect_last_owner on memberships
```

## Owner prerequisites (provider setup, not code)

Each item needs the owner's account. Record the date and outcome in the progress evidence log.

1. **Clerk development instance `AdAura`.** Organizations and forced organization selection are already on. **Still to do (blocks Tasks 9–10):** create custom roles `org:owner`, `org:editor` and `org:viewer` (Dashboard → Organizations → Roles & Permissions). Change the creator role from `org:admin` to `org:owner`, set the default member role to `org:viewer`, and leave `org:admin`/`org:member` unassigned. Until this is done, every new creator's token carries `rol: "admin"` and the API correctly refuses it with `role_unmapped`. Keep session token claims on **v2**. Optionally turn off Google sign-in, since FR-001 only requires email and password. Afterwards, re-read `organization_settings` with the Clerk connector and record the result.
2. **Keys** in `client/.env.local` and `api/.env` (never committed): `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `ADAURA_CLERK_SECRET_KEY`, `ADAURA_CLERK_JWT_KEY` (PEM from **API keys → Show JWT public key**), `ADAURA_CLERK_ISSUER` (Frontend API URL), `ADAURA_CLERK_WEBHOOK_SECRET`.
3. **Webhook endpoint** `POST {api-origin}/v1/webhooks/clerk` subscribed to `user.*`, `organization.*` and `organizationMembership.*`. Local delivery needs a tunnel to `127.0.0.1:8000`. Automated tests sign their own fixtures with the Svix library.
4. **Runtime role passwords** (Task 2). The owner sets them in the Supabase SQL editor. Claude does not handle these passwords.

## Global Constraints

- Role names are **Owner, Editor, Viewer** everywhere (UI, API, Clerk mapping). Never Admin/Analyst.
- Clerk role key → local role: `org:owner`→`owner`, `org:editor`→`editor`, `org:viewer`→`viewer`. **Any other value fails closed (403 `role_unmapped`).**
- A personal session (no active organization) or a pending session (`sts: "pending"`) gets no business data: 403 `organization_required`.
- Error body: `{"code": str, "message": str, "request_id": str}`. Status codes: `401` missing or expired session, `403` forbidden or no organization, `404` resource in another business **identical to** an unknown ID, `409` stale or pending state, `422` invalid input.
- API prefix `/v1`. UTC timestamps. Clerk IDs are strings. Local IDs are UUIDs.
- Browser never receives database credentials, the Clerk secret key or privileged Supabase keys.
- Tenant context is set **transaction-locally** (`set_config(..., true)`) on every tenant query, by API and workers alike.
- Python 3.12, uv 0.13.11 and `uv run --frozen`. Node 24 and pnpm 11.25.0 with a frozen lockfile. After adding deps, regenerate the lockfiles and commit them.
- After any API route change: `uv run --frozen python -m adaura.api.export_openapi ../client/openapi.json` (from `api/`), then `pnpm api:generate` (from `client/`).
- Every change set updates `README.md`. Handoff updates `docs/agent/PROGRESS.md` and labels evidence as fixture / local integration / provider sandbox.
- Module placement follows D12: identity code in `api/adaura/domain/identity` and `client/src/features/identity`. Nothing in this plan writes to `domain/campaigns` or `domain/billing`.
- Configuration comes from environment variables only (`ADAURA_*` for the API). The Google Cloud deployment later supplies them from Secret Manager (D10), so the code reads no files or cloud APIs for secrets.
- Visual: plum `#282331` navigation, canvas `#F8F7F6`, Instrument Sans, focus ring 2 px `#8257AA` offset 3 px. See `design.md`.

## Review Focus

1. **Membership revoked while the token is still valid.** Clerk removes a member (webhook projected `removed`) and the same unexpired token calls `/v1/me`. Expect 403 `membership_inactive`, never business data. Covered by Task 5 `test_removed_membership_is_denied_with_valid_token`.
2. **Webhook ordering.** `organizationMembership.created` arrives before `user.created`, or `organization.deleted` arrives before a stale `organization.updated`. Expect a converged state with no resurrected access. Covered by Task 6 `test_membership_before_user_converges` and `test_stale_update_after_delete_is_ignored`.
3. **Default Clerk role left enabled.** A token carries `o.rol = "admin"` or `"member"`. Expect 403 `role_unmapped`, not a silent Viewer or Owner. Covered by Task 4 `test_unknown_role_fails_closed` and Task 5.
4. **Same user, two businesses, different roles, switched in another tab.** The API must use the token's `o.id` for every request, not any cached business. Covered by Task 8 `test_same_user_sees_role_of_active_org` and Task 10 e2e `org switch`.
5. **Demoting or removing the last Owner.** Expect 409 `last_owner` from the API before any Clerk call, and the DB trigger as a backstop. Covered by Task 7 `test_last_owner_cannot_be_demoted`.

---

### Task 1: Bring the applied cloud migrations into source control

**Files:**
- Rename: `api/supabase/migrations/20261201201937_foundation_smoke_results.sql` → `api/supabase/migrations/20261204082013_foundation_smoke_results.sql`
- Create: `api/supabase/migrations/20261204082053_tenancy_foundation.sql`, `20261204082129_runtime_foundation.sql`, `20261204082203_billing_foundation.sql`
- Create: `api/tests/unit/test_migrations.py`

**Interfaces:** Produces the reviewed SQL that every later task relies on.

- [ ] **Step 1:** Export each migration's `statements` verbatim from `supabase_migrations.schema_migrations` (Supabase connector `execute_sql`, `select version, name, statements ... order by version`). Write each to `<version>_<name>.sql`, joining statements with `;\n`. Confirm the smoke file's statements are byte-identical to the repo file before renaming it.
- [ ] **Step 2: Write `test_migration_files_match_cloud_history_order`.** List `api/supabase/migrations/*.sql` and assert the versions are exactly `["20261204082013", "20261204082053", "20261204082129", "20261204082203"]` in sorted order, with every name matching `^\d{14}_[a-z_]+\.sql$`.
- [ ] **Step 3:** `uv run --frozen pytest tests/unit/test_migrations.py -v` → PASS.
- [ ] **Step 4: Review the SQL.** Check that every `adaura.*` table has RLS enabled and that no role has `BYPASSRLS`. List any table without a policy (`progress_streams`). For each finding, record "intended (accessed only through SECURITY DEFINER function)" or "missing policy", and open a follow-up migration for any real gap. Run the Supabase connector `get_advisors` (security) and paste the redacted summary into the progress log.
- [ ] **Step 5: Commit.** `git add api/supabase/migrations api/tests/unit/test_migrations.py` → `git commit -m "Record applied P1 foundation migrations in source control"`

### Task 2: Provision runtime logins and close the skipped P0 cloud checks

**Files:**
- Modify: `api/.env.example` (document `ADAURA_DATABASE_URL`/`ADAURA_WORKER_DATABASE_URL` usernames `adaura_api.xsroxlmxuunbwryzvmur` / `adaura_worker.xsroxlmxuunbwryzvmur`)
- Modify: `README.md` (Supabase section: project is selected, pooler usernames)

- [ ] **Step 1 (owner, SQL editor):** `alter role adaura_api login password '<generated>'; alter role adaura_worker login password '<generated>';`, then put the session-pooler URLs with `sslmode=require` in `api/.env`.
- [ ] **Step 2:** From `api/`, with `ADAURA_RUN_CLOUD_TESTS=1` set, run `uv run --frozen pytest -m integration -v`. Expected: the three previously skipped cloud cases pass, covering role isolation, full readiness and receipt replay.
- [ ] **Step 3:** Start the API and run `curl -s -o NUL -w "%{http_code}" http://127.0.0.1:8000/ready` → `200`.
- [ ] **Step 4:** Update the README and the `.env.example` comments. Commit with `git commit -m "Point API and workers at the selected Supabase test project"`.

### Task 3: Clerk settings and offline session-token verification

**Files:**
- Modify: `api/pyproject.toml` (add `pyjwt[crypto]>=2.10,<3`, `svix>=1.40,<2`, `clerk-backend-api>=3,<5` ⚠ confirm current major), `api/uv.lock`
- Modify: `api/adaura/settings.py`, `api/.env.example`
- Create: `api/adaura/adapters/clerk_tokens.py`
- Create: `api/tests/unit/test_clerk_tokens.py`, `api/tests/fixtures/clerk.py` (RSA keypair and `make_token(**claims)` helper)

**Interfaces:**
- Produces: `class ClerkSettings` fields on `ApiSettings`: `clerk_jwt_key: SecretStr | None`, `clerk_issuer: str | None`, `clerk_authorized_parties: list[str] = ["http://127.0.0.1:3000"]`, `clerk_secret_key: SecretStr | None`, `clerk_webhook_secret: SecretStr | None`.
- Produces: `@dataclass(frozen=True) class VerifiedSession: clerk_user_id: str; session_id: str; clerk_org_id: str | None; org_role: str | None; pending: bool; expires_at: datetime`. `pending` is `sts == "pending"`. A pending session has no usable organization, so `clerk_org_id` and `org_role` are `None` whenever `pending` is true.
- Produces: `class SessionTokenError(Exception): code: Literal["session_invalid", "session_expired"]`
- Produces: `def verify_session_token(token: str, *, public_key_pem: str, issuer: str, authorized_parties: Sequence[str], leeway_s: int = 5) -> VerifiedSession`

- [ ] **Step 1: Write the failing tests** in `test_clerk_tokens.py`. Claims use the confirmed v2 shape `{"sub","sid","iss","azp","exp","nbf","iat","v":2,"sts","o":{"id","rol","per"}}` (no `slg`, because slugs are off):
  - `test_valid_token_returns_session`: with `o.rol = "owner"`, asserts `clerk_user_id == "user_A"`, `clerk_org_id == "org_1"`, `org_role == "owner"` and `pending is False`.
  - `test_personal_session_has_no_org`: without the `o` claim, `clerk_org_id is None`.
  - `test_pending_session_has_no_org`: `sts = "pending"` (even with an `o` claim present) gives `pending is True`, `clerk_org_id is None` and `org_role is None`.
  - `test_missing_azp_is_accepted`: without the `azp` claim, verification succeeds, because Clerk omits it when `Origin` is empty.
  - `test_expired_token_raises_session_expired`: `exp = now - 60` raises code `"session_expired"`.
  - `test_not_yet_valid_raises_session_invalid`: `nbf = now + 60`.
  - `test_wrong_issuer_rejected`, `test_unlisted_azp_rejected`, `test_tampered_signature_rejected`, `test_hs256_alg_rejected` (only RS256 is accepted).
- [ ] **Step 2:** `uv run --frozen pytest tests/unit/test_clerk_tokens.py -v` → FAIL (module missing).
- [ ] **Step 3:** Implement with `jwt.decode(token, key, algorithms=["RS256"], issuer=issuer, options={"require": ["exp","nbf","sub","sid","iss"]}, leeway=leeway_s)`. Check `azp` against `authorized_parties` only when the claim is present. Normalize `o.rol` by stripping a leading `org:` defensively. Clerk sends it without the prefix, but webhooks and the backend API use `org:`-prefixed keys.
- [ ] **Step 4:** Rerun → PASS. Run `ruff check` and `mypy adaura` → clean.
- [ ] **Step 5: Commit** `"Verify Clerk session tokens in FastAPI"`.

### Task 4: Roles and capabilities (domain, no I/O)

**Files:**
- Create: `api/adaura/domain/identity/roles.py`
- Create: `api/tests/unit/test_roles.py`

**Interfaces:**
- Produces: `class MemberRole(StrEnum): OWNER="owner"; EDITOR="editor"; VIEWER="viewer"`
- Produces: `class Capability(StrEnum): VIEW_WORKSPACE; EDIT_BRAND_AND_DRAFTS; APPROVE_PLAN_AND_CONTENT; AUTHORIZE_SPEND; PREPARE_SPEND_PROPOSAL; MANAGE_TEAM_ACCOUNTS_BILLING; VIEW_CONNECTION_AVAILABILITY`
- Produces: `class UnmappedRole(Exception)`, `def map_clerk_role(rol: str | None) -> MemberRole`, `def capabilities(role: MemberRole) -> frozenset[Capability]`, `def can(role: MemberRole, cap: Capability) -> bool`

- [ ] **Step 1: Write the failing tests.**
  - `test_clerk_role_mapping`: parametrize `("owner", OWNER)`, `("org:editor", EDITOR)`, `("viewer", VIEWER)`.
  - `test_unknown_role_fails_closed`: parametrize `["admin", "org:member", "", None, "OWNER"]`, each raising `UnmappedRole`.
  - `test_capability_matrix`: an exact set per role from the PRD table. OWNER has all seven. EDITOR has `{VIEW_WORKSPACE, EDIT_BRAND_AND_DRAFTS, APPROVE_PLAN_AND_CONTENT, PREPARE_SPEND_PROPOSAL, VIEW_CONNECTION_AVAILABILITY}`. VIEWER has `{VIEW_WORKSPACE, VIEW_CONNECTION_AVAILABILITY}`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement as a module-level `dict[MemberRole, frozenset[Capability]]`. **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Add Owner, Editor and Viewer capability policy"`.

### Task 5: Authenticated request context, error envelope and tenant transaction

**Files:**
- Create: `api/adaura/api/errors.py`, `api/adaura/api/dependencies/__init__.py`, `api/adaura/api/dependencies/auth.py`
- Create: `api/adaura/adapters/tenancy.py`, `api/adaura/adapters/clerk_directory.py`
- Modify: `api/adaura/api/main.py` (register the exception handler, plus a CORS allowlist from `clerk_authorized_parties`)
- Create: `api/tests/unit/test_auth_dependency.py` (fakes for the DB lookup and the directory), `api/tests/integration/test_tenancy_cloud.py`

**Interfaces:**
- Consumes: `verify_session_token`, `VerifiedSession` (Task 3), `map_clerk_role`, `MemberRole` (Task 4).
- Produces: `class ApiError(Exception): status: int; code: str; message: str` and the handler returning the global error body with `request.state.request_id`.
- Produces: `@dataclass(frozen=True) class Member: user_id: UUID; business_id: UUID; membership_id: UUID; role: MemberRole; clerk_user_id: str; clerk_org_id: str`
- Produces: `async def resolve_member(conn: AsyncConnection, clerk_user_id: str, clerk_org_id: str) -> Member | None`, which calls `adaura.resolve_member`. It returns `None` when there is no **active** membership.
- Produces: `@asynccontextmanager async def tenant_transaction(pool: AsyncConnectionPool, member: Member) -> AsyncIterator[AsyncConnection]`, which begins a transaction and runs `select set_config('adaura.business_id', %s, true), set_config('adaura.user_id', %s, true)`.
- Produces: `class ClerkDirectory(Protocol): async def get_membership(self, clerk_org_id: str, clerk_user_id: str) -> ClerkMembership | None`. The `ClerkMembership` fields are `(clerk_membership_id, clerk_org_id, org_name, clerk_user_id, email, display_name, role_key, updated_at)`. A `ClerkBackendDirectory` wraps `clerk-backend-api` ⚠.
- Produces: FastAPI dependency `async def current_member(request: Request) -> Member`.

- [ ] **Step 1: Write failing unit tests** with a fake `resolve_member`, a fake directory and the Task 3 token fixture:
  - `test_missing_bearer_is_401_session_required`
  - `test_expired_token_is_401_session_expired`
  - `test_personal_session_is_403_organization_required`
  - `test_pending_session_is_403_organization_required` (`sts = "pending"`, the choose-organization task is not yet done)
  - `test_unmapped_role_claim_is_403_role_unmapped`
  - `test_resolved_member_is_returned`. The role comes **from the local membership**, not the token. When they differ, the local role wins and a log line `role_claim_mismatch` is emitted.
  - `test_first_login_reconciles_from_clerk`. Resolve returns None, the directory returns a membership, the projection runs (fake records the three `project_clerk_*` calls) and the Member is returned.
  - `test_unresolvable_membership_is_409_membership_pending`. Both lookups return None. Body `code == "membership_pending"`, and the `Retry-After: 2` header is present.
  - `test_removed_membership_is_denied_with_valid_token` (Review Focus 1). Resolve returns None, the directory returns None, and the result is 403 `membership_inactive`. Directory None for an org the token names maps to 403. Directory **error** maps to 409 pending.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement `current_member` in that order. Store the pool on `app.state.postgres` (exists) and the directory on `app.state.clerk_directory`. If the database or Clerk settings are missing, return 503 `identity_unavailable`. **Step 4:** Run → PASS.
- [ ] **Step 5: Write the cloud integration test** `test_tenant_transaction_scopes_rls` (marker `integration`, skipped without `ADAURA_RUN_CLOUD_TESTS`). Seed two businesses through the `project_clerk_*` functions as `adaura_worker`, using unique random Clerk IDs per run and removing them in teardown. Under `adaura_api`, check four things. Inside `tenant_transaction(member_A)`, `select count(*) from adaura.memberships` only counts A's rows. Inserting an `audit_log` row with `business_id = B` raises `InsufficientPrivilege`/RLS violation. Outside any tenant transaction, the select returns 0 rows. After the transaction ends, `current_setting('adaura.business_id', true)` is empty.
- [ ] **Step 6:** `uv run --frozen pytest -m integration tests/integration/test_tenancy_cloud.py -v` → PASS.
- [ ] **Step 7: Commit** `"Resolve verified Clerk sessions into tenant context"`.

### Task 6: Signed Clerk webhook inbox and idempotent projection

**Files:**
- Create: `api/adaura/api/routes/webhooks.py`, `api/adaura/domain/identity/clerk_events.py`
- Modify: `api/adaura/api/main.py` (include the router)
- Create: `api/tests/unit/test_clerk_events.py`, `api/tests/integration/test_clerk_webhook_cloud.py`, `api/tests/fixtures/clerk_events/*.json` (redacted fixtures for `user.created`, `organization.created`, `organizationMembership.created|updated|deleted`, `organization.deleted`)

**Interfaces:**
- Produces: `POST /v1/webhooks/clerk`. It reads the raw body and verifies `svix-id`, `svix-timestamp` and `svix-signature` with `svix.webhooks.Webhook(secret).verify(body, headers)`. A bad signature returns 400 `signature_invalid` with nothing persisted. Then `insert into adaura.inbox_events (provider, provider_event_id, event_type, occurred_at, payload) values ('clerk', svix_id, ...) on conflict (provider, provider_event_id) do nothing`. Apply the projection and set `processed_at` in the same transaction, then return 200. A projection error records `attempts+1, last_error` and returns 500 so Svix retries.
- Produces: `def to_projection(event: dict) -> list[ProjectionCall]` (pure). `ProjectionCall` is a tagged union `UserProjection | OrganizationProjection | MembershipProjection` carrying the exact `project_clerk_*` arguments. `provider_updated_at` comes from the payload `updated_at` (ms epoch → UTC). Deletes use `p_deleted = true`. Role keys go through `map_clerk_role`. An unmapped role projects the membership as `removed` and logs `role_unmapped`, so access is never granted.
- Consumes: `map_clerk_role` (Task 4).

- [ ] **Step 1: Write the failing unit tests** for `to_projection`, one per fixture type, asserting exact argument tuples. Add `test_unmapped_role_projects_as_removed` and `test_unknown_event_type_is_ignored` (an empty list, stored but not an error).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5: Write the cloud integration tests.** Sign the fixtures with `svix.webhooks.Webhook(test_secret).sign(...)` and post them through `httpx.AsyncClient(transport=ASGITransport(app))`:
  - `test_bad_signature_persists_nothing`
  - `test_duplicate_delivery_has_one_effect`. Post the same `svix-id` twice and get 200 both times, with exactly one inbox row and one membership.
  - `test_membership_before_user_converges` (Review Focus 2). Post `organizationMembership.created` first, then `user.created`, and expect an active membership resolvable via `resolve_member`. If the SQL function rejects an unknown user, record that and make the handler return 500 so Svix redelivers. Assert convergence after the redelivery.
  - `test_stale_update_after_delete_is_ignored`. Post `organization.deleted` at t=2, then `organization.updated` at t=1, and expect `businesses.deleted_at` to remain set.
  - `test_membership_deleted_revokes_access`. After deletion, `resolve_member` returns no row.
- [ ] **Step 6:** Run integration → PASS. **Step 7: Commit** `"Ingest signed Clerk webhooks through the inbox"`.

### Task 7: `GET /v1/me`, `GET /v1/members`, `PATCH /v1/members/{membership_id}`

**Files:**
- Create: `api/adaura/api/routes/identity.py`, `api/adaura/domain/identity/members.py`
- Modify: `api/adaura/adapters/clerk_directory.py` (add `update_membership_role(clerk_org_id, clerk_user_id, role_key)`)
- Modify: `api/adaura/api/main.py`, `client/openapi.json`, `client/src/server/api-schema.d.ts` (generated)
- Create: `api/tests/unit/test_identity_routes.py`

**Interfaces:**
- Consumes: `current_member`, `tenant_transaction`, `Member`, `can`, `capabilities`, `ClerkDirectory`.
- Produces: `GET /v1/me` → `MeResponse{user: {id, email, display_name}, business: {id, name}, role: "owner"|"editor"|"viewer", capabilities: list[str]}`.
- Produces: `GET /v1/members` → `{members: [{membership_id, user_id, email, display_name, role, state}]}` (any role, `VIEW_WORKSPACE`).
- Produces: `PATCH /v1/members/{membership_id}` with body `{role, expected_revision: int}`. It requires `MANAGE_TEAM_ACCOUNTS_BILLING`, otherwise 403 `forbidden`. A membership outside the business returns 404 `not_found`, the same as an unknown ID. A stale `expected_revision` returns 409 `stale_revision`. Demoting the last active owner returns 409 `last_owner`. Otherwise the route calls `ClerkDirectory.update_membership_role`, projects the returned membership immediately and returns `200 {membership}` with the new revision. The webhook later converges the same state idempotently.

- [ ] **Step 1: Write the failing tests.** Use dependency overrides for `current_member` and a fake directory, with the DB layer faked behind `members.py` functions.
  - `test_me_returns_business_role_and_capabilities` (owner gets 7 capabilities)
  - `test_viewer_can_list_members`
  - `test_editor_cannot_change_role_403` and `test_viewer_cannot_change_role_403` (FR-005 denied action per role)
  - `test_owner_changes_role` (FR-005 permitted action), checking that the directory was called with `"org:editor"`
  - `test_foreign_membership_id_is_404_same_body_as_unknown` (FR-005 cross-org ID)
  - `test_stale_revision_is_409`
  - `test_last_owner_cannot_be_demoted` (Review Focus 5), checking that the directory was **not** called
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Export OpenAPI and regenerate client types. `pnpm api:check` → no drift.
- [ ] **Step 6: Commit** `"Add identity and team membership endpoints"`.

### Task 8: Two-tenant, three-role API acceptance (cloud)

**Files:**
- Create: `api/tests/integration/test_identity_acceptance_cloud.py`
- Create: `api/tests/fixtures/tenants.py` (seeds Business A {user U1 owner, U2 editor, U3 viewer} and Business B {U1 viewer, U4 owner} via `project_clerk_*`, with random suffixes and teardown)

**Interfaces:** Consumes Tasks 3–7 end to end, through the ASGI client, with tokens from the Task 3 fixture signed by the test key. `ADAURA_CLERK_JWT_KEY` is overridden in the test settings.

- [ ] **Step 1: Write the tests.**
  - `test_same_user_sees_role_of_active_org` (Review Focus 4). U1 with `o.id=A` gets role `owner`, U1 with `o.id=B` gets `viewer` and B's name.
  - `test_shared_business_data_visible_to_both_members` (FR-004). U1 and U2 in A see the same member list of 3.
  - `test_role_matrix_through_api` (FR-005). Parametrize the PATCH by role: owner 200, editor 403, viewer 403.
  - `test_cross_org_membership_id_is_404`. U4 (B owner) patches A's membership and gets 404.
  - `test_no_token_401_and_expired_401` (FR-002, FR-003)
  - `test_org_not_member_is_403_membership_inactive`. U2's token claims `o.id=B`.
- [ ] **Step 2:** `ADAURA_RUN_CLOUD_TESTS=1 uv run --frozen pytest -m integration -v` → all PASS. Paste the redacted pass summary into progress later.
- [ ] **Step 3: Commit** `"Prove two-tenant role isolation through the API"`.

### Task 9: Next.js Clerk integration and workspace shell

**Files:**
- Modify: `client/package.json`, `client/pnpm-lock.yaml` (add `@clerk/nextjs` ⚠ latest that supports Next 16; dev: `@clerk/testing`)
- Modify: `client/.env.example` (`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in`, `NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up`)
- Create: `client/src/proxy.ts`, using `clerkMiddleware` from `@clerk/nextjs/server` with Clerk's documented `config.matcher`. Public routes are `createRouteMatcher(["/sign-in(.*)", "/sign-up(.*)", "/select-business(.*)", "/status"])`, and every other route calls `await auth.protect()`. `/select-business` must be public because Clerk treats a pending session as signed out. The workspace layout repeats the check (Clerk's guidance is to check in each protected resource, not only in the proxy).
- Modify: `client/src/app/layout.tsx` (wrap in `<ClerkProvider>` with appearance variables from `design.md`. Move the current status page to `/status`.)
- Create: `client/src/app/sign-in/[[...sign-in]]/page.tsx`, `client/src/app/sign-up/[[...sign-up]]/page.tsx`. These are split-panel pages matching `screens/01-authentication.png`: plum brand panel left, Clerk `<SignIn/>`/`<SignUp/>` right.
- Create: `client/src/app/select-business/page.tsx`, rendering `<TaskChooseOrganization redirectUrlComplete="/desk"/>`. Register it in the root layout as `<ClerkProvider taskUrls={{ "choose-organization": "/select-business" }}>`. The instance forces organization selection, so this session task is how a new user creates or picks their first business. Later switching uses `<OrganizationSwitcher/>` in the shell.
- Create: `client/src/app/(workspace)/layout.tsx`. The sidebar (236 px, plum) holds the wordmark, nav placeholders and the empty ad-accounts state (FR-006 deferred). The top bar holds `<OrganizationSwitcher hidePersonal afterSelectOrganizationUrl="/desk"/>` and `<UserButton/>`. When `auth()` has no `orgId`, redirect to `/select-business`.
- Create: `client/src/app/(workspace)/desk/page.tsx`, which calls `/v1/me` and shows business name, role badge (text plus color) and capabilities. The 409 `membership_pending` result renders "Finishing setup for this business" with a keyboard-focusable **Retry** button.
- Modify: `client/src/server/api.ts`. `getApiClient()` becomes `async`, reads `(await auth()).getToken()` and sets `Authorization: Bearer`. A 401 redirects to `/sign-in`, a 403 `organization_required` redirects to `/select-business`.
- Create: `client/src/features/identity/role-badge.tsx`, `client/src/features/identity/membership-pending.tsx`

**Interfaces:** Consumes `GET /v1/me` types from `api-schema.d.ts` (Task 7).

- [ ] **Step 1:** Install the deps and run `pnpm typecheck` → passes with the new files stubbed.
- [ ] **Step 2:** Implement the pages and the shell. Compare against `01-authentication.png` at 1280 and 1600 px and at the 700 px drawer width.
- [ ] **Step 3:** Run `pnpm lint`, `pnpm typecheck` and `pnpm build` → all pass.
- [ ] **Step 4:** Manual smoke with both apps running. Signing up a new user creates a business, the desk shows **Owner**, and the API log shows `/v1/me 200`.
- [ ] **Step 5: Commit** `"Add Clerk sign-in, business selection and workspace shell"`.

### Task 10: Browser acceptance for FR-001 to FR-005

**Files:**
- Create: `client/tests/e2e/global.setup.ts` (`clerkSetup()` from `@clerk/testing/playwright` ⚠)
- Create: `client/tests/e2e/identity.spec.ts`
- Modify: `client/playwright.config.ts` (setup project and env)
- Modify: `.github/workflows/foundation.yml` (Clerk test keys from GitHub secrets. Skip the identity spec when the secrets are absent and print "Clerk e2e skipped: secrets not configured".)

**Interfaces:** Test users use the `+clerk_test` email convention and verification code `424242` ⚠. The test runs create them, and they are recorded in `client/tests/e2e/fixtures/identity.md` (no passwords committed; generated at run time).

- [ ] **Step 1: Write the tests.**
  - `sign up with email and password lands on business creation` (FR-001), plus `weak password shows a field error`
  - `signed-out deep link to /desk redirects to sign-in and returns after sign-in` (FR-002)
  - `sign out returns to sign-in and /desk is no longer reachable` (FR-003)
  - `org switch shows the other business and its role` (FR-004, Review Focus 4). The user is Owner in A and Viewer in B. After switching, the desk shows B's name and **Viewer**.
  - `viewer does not see team management actions` (FR-005)
  - `membership pending shows retry and recovers` (route-intercept the first `/v1/me` with 409)
- [ ] **Step 2:** `pnpm test:e2e` with the API running → PASS. Run the keyboard-only pass on sign-in and the switcher, with focus visible.
- [ ] **Step 3: Commit** `"Add identity browser acceptance tests"`.

### Task 11: Documentation and handoff

**Files:**
- Modify: `README.md` (status, Clerk setup, new env vars, routes, test commands, and planned vs implemented)
- Modify: `docs/agent/PROGRESS.md` (P0 database gates → Verified, with `AdAura` recorded as the selected Supabase Cloud test project. Google Cloud provisioning stays open. Add the P1 row split into "P1a FR-001–005" (Implemented/Verified at the evidence level reached) and "P1b/P1c Planned". Add evidence rows for Tasks 1, 2, 8 and 10, the migration drift finding and the Clerk dependency row.)
- Modify: `docs/agent/ALIGNMENT.md` (**D13** · Clerk role keys. D11 is Taskiq and D12 is the module layout, both taken on 4 December. Record `org:owner|editor|viewer`, fail-closed mapping, local role authoritative over token claim, and personal accounts disabled. Date and FR-004/005.)
- Modify: `docs/agent/REQUIREMENTS-TRACEABILITY.md` only if an acceptance statement changed.

- [ ] **Step 1:** Write the updates. Verify every relative link: `rg -o '\]\(([^)]+)\)' README.md docs/agent/*.md` and check each path exists.
- [ ] **Step 2:** Run the full validation table from the README in both roots → all pass.
- [ ] **Step 3: Commit** `"Document identity and tenancy slice"`.

## Deferred, with owners' decisions needed

- **Deployed environment.** Google Cloud is now chosen (D10), but no Cloud Run service exists yet. A Vercel preview is useful only once the API has an HTTPS Cloud Run origin for `ADAURA_API_ORIGIN`. At that point, three settings change together. Add the Vercel origin to `ADAURA_CLERK_AUTHORIZED_PARTIES` and the CORS allowlist. Point the Clerk webhook at the Cloud Run URL. Create the Vercel project with root `client`, Node 24 and `ENABLE_EXPERIMENTAL_COREPACK=1`. Creating Google Cloud and Vercel resources is an account change, so it waits for the owner. It is a separate P0 slice, not part of P1a.
- **Revocation-sensitive checks** (Clerk live session lookup before spend) move to P4, where the first spend-changing command exists.
- **Invitations** (`POST /v1/invitations`) belong to the `10-accounts-team` screen work. FR-004 is satisfied here by Clerk's own organization invitations plus the webhook mirror.
