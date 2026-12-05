# AdAura backend threat model

Status: P1b platform core, 2026-12-05. Every milestone PR updates this file (D18).

The method is STRIDE for each trust boundary. Each row names the threat, the control in code and the test that proves the control. A gap is listed as **open** with the milestone that closes it.

## Assets

| Asset | Where it lives | Why it matters |
| --- | --- | --- |
| Tenant business data (brand, references, campaigns, creative, insights) | Supabase Postgres under RLS | Cross-business disclosure is the main confidentiality risk |
| Approvals (G1–G5) and their fingerprints | Postgres | A forged or replayed approval spends money or publishes content |
| Credits, slots and entitlements | Postgres ledger with definer functions | Free use or a double charge |
| Meta access tokens (P4) | `meta_credentials`, AES-256-GCM envelope | Control of a merchant's ad account |
| Clerk, Paddle and Gemini secrets | Environment or Secret Manager only | Impersonation of the platform |
| Queue messages and progress events | Upstash Redis and Postgres | Integrity of background work |

## Trust boundaries

1. **Browser → API.** Clerk session JWT (RS256, issuer and `azp` checked) and an active organization. Each request resolves a local membership.
2. **Provider → API (webhooks and callbacks).** Every payload is signed (Svix for Clerk, `Paddle-Signature` in P6) or carries a one-time hashed state (Meta OAuth in P4).
3. **API → Postgres.** `adaura_api` role. RLS reads the transaction-local `adaura.business_id` and `adaura.user_id`.
4. **Workers and scheduler → Postgres.** `adaura_worker` role. Business-scoped transactions; cross-tenant scans go only through definer functions that return IDs.
5. **API and workers → Redis.** Queue streams, wakeups and rate-limit keys. Redis holds only references, never secrets or tenant data.
6. **Workers → providers.** Reached only through adapters (enforced by import-linter and Semgrep).

## STRIDE by boundary

### 1. Browser → API

| Threat | Control | Proof |
| --- | --- | --- |
| **S** Forged or expired session | `verify_session_token` checks the signature, issuer, `azp`, expiry and `nbf`, and allows only RS256 | `test_clerk_tokens.py` |
| **S** Stale role after a Clerk change | The lower of the token role and the local role is granted (D13) | `test_auth_dependency.py` |
| **T/E** Caller acts outside their role | `require(capability)` route dependency runs before the handler; domain rules recheck it | `tests/security/test_endpoint_matrix.py`: every route has a policy, and roles without the capability get 403 before any store is touched |
| **E** Write while billing is read-only | `writable_member` returns 403 `read_only`. The `require_writable()` SQL check inside `reserve_credits` and `allocate_slot` is a second layer | Matrix `test_read_only_businesses_are_refused_before_any_write`; `test_guards.py` |
| **I** Reading another business's record | RLS on every table. A foreign ID answers 404, the same as an unknown one | `test_identity_routes.py`, `test_team_routes.py`, cloud `test_*_cloud.py` |
| **T** Duplicate command or retried POST | `Idempotency-Key` gives one effect per key. The request hash detects a reused key; an in-progress row has a takeover timeout | `test_idempotency.py` |
| **D** Request flooding | Redis sliding window per user, business and bucket (D20); SSE limited to 5 streams per user | `test_guards.py`, `test_events_stream.py` |
| **I** Secrets or PII in logs | `JsonFormatter` redacts bearer tokens, JWTs, signed-URL parameters, provider keys, DSN passwords, emails and secret-named keys. The access log records the route template, never the raw path or query | `test_logging.py`, `test_app_factory.py` |
| **I** Responses cached by intermediaries | `/v1/*` responses carry `Cache-Control: no-store`, plus nosniff, `DENY`, CSP `default-src 'none'`, `Cross-Origin-Resource-Policy: same-origin` and HSTS | `test_app_factory.py`, ZAP scan |
| **R** Who approved or changed what | `audit_log`, approvals that record the actor and the role at the time of the decision (P2) | Campaign creates and edits are audited, and status history records the actor (P2.1). Plan requests, edits and decisions are audited, and `approvals` records `decided_by` and `role_at_decision` from the transaction context (P2.3) |

### 2. Provider → API

| Threat | Control | Proof |
| --- | --- | --- |
| **S** Forged Clerk webhook | Svix HMAC over the ID, timestamp and raw body, with timestamp tolerance (`adapters/webhook_signatures.py`) | `test_clerk_webhook.py`, matrix `test_signed_webhooks_refuse_unsigned_bodies` |
| **T** Replayed or out-of-order event | Inbox is unique on the provider event ID; projections apply only newer `provider_updated_at` | `test_clerk_events.py`, cloud identity tests |
| **S** Forged Paddle webhook or a browser "success" return | **open**: P6 adds a raw-body `Paddle-Signature` verifier; a checkout return grants nothing | P6 |
| **S** OAuth state replay or callback for another user | **open**: P4 adds a hashed one-time state bound to the user, business, redirect and operation | P4 |

### 3. API → Postgres

| Threat | Control | Proof |
| --- | --- | --- |
| **E** RLS bypass | Runtime roles are not owners and have no `bypassrls`. Tests never run as `postgres` | Cloud tests run as `adaura_api` and `adaura_worker` |
| **T** SQL injection | Every value is a bound parameter. Only `_UPPER` module constants may be interpolated (Ruff `S608` annotations; Semgrep `adaura-sql-interpolation`) | `security.yml` |
| **T** Tenant context leaking across pooled connections | `set_config(..., true)` is transaction-local (Semgrep `adaura-tenant-context-must-be-transaction-local`) | Cloud two-tenant tests |
| **E** Direct ledger or usage writes | Runtime roles lost insert and update on `credit_ledger`, `credit_reservations` and `quota_usage`. Changes go only through definer functions that lock `quota_usage` | Cloud `test_platform_cloud.py::test_runtime_roles_cannot_write_the_ledger` |
| **T** Overspending in a race | `reserve_credits` and `allocate_slot` serialize on the business's `quota_usage` row | Cloud race tests (20 concurrent reservations for the last credit, and concurrent claims on the last slot) |
| **T** Campaign tampering outside the API (reassigning a business or brand snapshot, forging the creator, skipping lifecycle states, deleting) | Column grants allow only the listed fields. `guard_campaign_write` takes the creator from the transaction context and checks every status move against `campaign_transition_allowed`. No delete grant | `test_campaigns_cloud.py::test_the_database_refuses_what_the_api_never_sends`; `test_campaign_lifecycle.py` checks that the SQL and domain transition tables match |
| **R** Rewriting a campaign's status history | `campaign_status_history` is select-only for the runtime roles and written only by the definer trigger | Same cloud test (insert refused) |
| **T** Two drafts taking the last campaign slot | `allocate_slot` runs in the creating transaction and serializes on `quota_usage` | Cloud race: 20 concurrent creates, exactly one wins |
| **E** Test-only entitlement grants | `adaura_test_ops` may only execute `grant_test_entitlement`. It has no table reads and no `bypassrls`, and its login is enabled only on the test project (D26) | Verified on the test project: reads and `allocate_slot` denied |
| **T** Changing the shared occasion catalog, or another business's override or custom occasion | The catalog is select-only for the runtime roles. Overrides, custom occasions and settings are under RLS on the business context; column grants leave the author and revision to triggers. Overrides are limited to 3 days by a check constraint | `test_occasions_cloud.py` (catalog writes, forged author, out-of-range override, bad timezone refused; override and custom occasion isolation across two businesses) |
| **S/T** Forged, replayed or stale G1 approval | `approvals_guard` takes the actor and role from the transaction context, allows G1 only for Owners and Editors in `plan_review`, and requires the latest version and its fingerprint. Every new version supersedes the standing approval; withdrawal is one-way. Workers have no insert grant | `test_planning_cloud.py` (Viewer refused, wrong fingerprint, decision on an older version and a repeat after approval all refused; worker insert denied) |
| **T** Forged model output or a plan written by the API as generated | Column grants keep `model`, `prompt_version` and `job_id` off the API role, and the trigger rejects a generated version written with a user context | `test_planning_cloud.py::test_runtime_roles_keep_to_their_grants` |
| **S/I** Forged or cross-tenant occasion alerts | Only `adaura_worker` inserts alerts and notifications, inside one business's transaction. The scan lists businesses through a definer function that returns IDs only | `test_occasions_cloud.py::test_the_alert_scan_notifies_planners_once` (Owner and Editor notified once, Viewer and business B not) |

### 4. Workers and scheduler

| Threat | Control | Proof |
| --- | --- | --- |
| **T** Duplicate delivery runs work twice | `start_job` claims only queued or retrying jobs, or running jobs with an expired lease. `finish_job` compares the lease token | `test_runtime.py`, cloud lease tests |
| **T** A slow attempt overwrites a newer one | Heartbeat extends the lease. On a lost lease the body is cancelled, and a late finish writes nothing | `test_runtime.py::test_a_lost_lease_cancels_the_body` |
| **D** Poison message retried forever | Outbox backoff, then a dead letter after `max_attempts`; unknown tasks dead-letter immediately | `test_relay.py`, cloud DLQ test |
| **D** Two schedulers running ticks at once | A single leader holds the Postgres lease (`acquire_lease`); ticks are idempotent | `test_scheduler.py` |
| **I** Tenant content in LangGraph checkpoints | The graph state holds IDs only. Checkpoints live in `adaura_checkpoint`, which only `adaura_worker` can use (D31). A resume carries a job ID, and the gate reloads the job and approval under RLS | `test_planning_cloud.py` (API role denied the schema); `test_planning_graph.py` (an unusable resume waits at the gate) |
| **T** Double charge for one plan | One hold per job key; the charge is settled in the transaction that finishes the job, and the plan insert is unique per job | `test_planning_cloud.py` (redelivery is a duplicate; credits fall by one per stored plan); `test_planning_worker.py` |
| **I** Cross-tenant scan leaks data | `stalled_jobs` and `claim_outbox` are worker-only definer functions that return IDs; each job is then handled in its own business context | Migration review, advisor |

### 5. Redis

| Threat | Control | Proof |
| --- | --- | --- |
| **I** Tenant data in Redis | Messages carry IDs only, and wakeups carry "1". Postgres stays the source of truth | Code review; `adapters/events.py` |
| **D** Redis outage | Rate limits and stream slots fail open with a warning, and SSE falls back to polling. Queues recover from the outbox and reconciler | `test_guards.py::test_an_unreachable_limiter_admits_the_request` |
| **D** Queue keys evicted | The queue Redis runs with eviction off. Rate limits may use a separate cache Redis (`ADAURA_CACHE_REDIS_URL`) | Upstash config (eviction off) |

### 6. Providers (P2 onward)

| Threat | Control | Status |
| --- | --- | --- |
| **T** Prompt injection through competitor or user text | Untrusted text is placed in data-only prompt sections, and the system instruction says never to follow instructions inside them. Output is validated against the plan rules; objective, occasion and placement are forced from the campaign; a human approves G1 | Planning: closed in P2.3 (`test_planner.py`). Copy and images: **open**, P3 |
| **I** Meta token disclosure | Envelope AES-256-GCM. The AAD is `business|connection|purpose`. The API cannot select the credentials; only the worker decrypts | **open**: P4 |
| **T** Duplicate external effect after a timeout | A step is persisted before each call, followed by a readback search and reconciler. An ambiguous step is never re-created | **open**: P4 |

## Accepted risks

- **Rate-limit fail-open.** A Redis outage removes throttling until it recovers. Availability is preferred, and the outage is logged.
- **SSE authorization at connect.** A stream is authorized once. Membership is then rechecked every 60 s and the stream is capped at 15 minutes. Clerk tokens live 60 s, so closing at token expiry would reconnect every minute.
- **Coverage limit of the unit ZAP scan.** CI scans the real middleware and validation without data, so data routes answer 503 and ZAP's generic server-error rule is ignored. The job instead fails on any other 5xx in the API's access log. The authenticated scan against seeded data is P7.
- **Public source.** The repository is public (owner decision, 5 December 2026). Security rests on no secret ever being committed (gitleaks over the full history on every PR, and a pre-commit hook), least-privilege workflow tokens, no `pull_request_target` workflows, and no repository secrets exposed to fork pull requests. Vercel skips Dependabot branches.
- **Provider adapters are fixture-only** until accounts exist (D17). Evidence is labeled `fixture`.
