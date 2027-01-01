# Data model and API contracts

This is the proposed contract for the first implementation. FastAPI owns the OpenAPI schema, SQL migrations own the physical schema, and approved source versions identify the payload an agent may act on. Implement one vertical slice at a time using the [technical plan](TECHNICAL-PLAN.md). The names below establish the intended resources and command boundaries before the application exists.

## Identity and tenant isolation

1. A signed-in Next.js client requests a Clerk session token for its active organization. Bearer-authenticated REST and streaming requests go to FastAPI. Server actions may call the same API on behalf of the signed-in user. A read that the API refuses with 401 `session_expired` is repeated once with a fresh token for the same session and business (`client/src/server/renewed-token.ts`, D77); commands and other refusals are not. A page whose read is refused with 401 `session_required` loads again in full, so Clerk can repair the session or lead to sign-in (D78). A server action that finds no session sends nothing to the API and answers `session_missing` to its form, which keeps its text and Idempotency-Key (D80).
2. FastAPI verifies signature, trusted issuer, expiry, validity window and allowed parties/audience as applicable to its Clerk instance. Resolve the verified user subject and active organization through unique string-valued Clerk IDs into local UUIDs. Deny a personal session access to business routes until the user selects or creates an organization. Expired or revoked sessions lose access. Use Clerk's current session state for revocation-sensitive access and before spend-changing work. [Clerk session verification](https://clerk.com/docs/guides/sessions/manual-jwt-verification)
3. Verify signed Clerk webhooks over raw bodies, save each unique provider event in an inbox and apply idempotent user, organization and membership projections. Deletion tombstones and event ordering prevent stale creates or updates from resurrecting access. On first login with projection lag, perform a trusted server-side membership lookup and reconcile. If proof is unavailable, return a retriable setup state. Recheck authoritative membership for sensitive requests and at the external mutation boundary. Clerk owns identity and organization membership. Keep the application role mapped locally to a Clerk role chosen for that organization. Fail closed on an unmapped role. Never store password material. [Clerk data synchronization](https://clerk.com/docs/guides/development/webhooks/syncing)
4. Use a private application schema via a restricted Postgres role without ownership or BYPASSRLS. Set verified tenant/actor identifiers **transaction-locally** when using a pool. Policies restrict reads and writes, including updates to ownership fields. Apply the same tenant context to workers. Keep identifiers for membership bootstrap and webhook ingestion behind narrow, separately privileged lookups. Tables exposed to a Data API require explicit grants and RLS. Clerk subjects are strings. Browser clients receive neither database credentials nor privileged Supabase keys. If a future client uses native Clerk-to-Supabase token integration, test its exact claims and RLS policies separately. [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Clerk integration](https://supabase.com/docs/guides/auth/third-party/clerk)
5. Require tenant-matching foreign keys for child resources. Query by the authenticated business and resource ID on every request, including SSE replay, object URLs, proposals and retries. Return the same unavailable-resource response for another business's IDs as for unknown IDs. Test two organizations sharing a user with different roles, plus an organization the user cannot access.

## Logical schema

All tenant resources carry `business_id`. Use internal UUIDs, timezone-aware instants and monotonic resource versions. Candidate keys below include tenant scope unless declared global. Immutable history carries creator, input and provider/policy versions. Tombstone identity data separately from preserved campaign and billing audit references.

| Records | Relations and essential constraints |
| --- | --- |
| `users`, `businesses`, `memberships`, `invitations` | Global unique Clerk user/org IDs. One active membership per user/business, local role and state, last provider update and tombstone. Record invitation state from Clerk. Maintain at least one active Owner for app-managed membership changes and reconcile provider-side changes. |
| `brand_profiles`, `brand_versions`, `reference_sites`, `reference_documents` | One current brand per business. Append a version for every saved change. Maximum three current competitor references. Store retrieval status, public source URL, capture time, sanitized text and optional vector with embedding model/version. Scope vector lookup to tenant and allowed documents. |
| `meta_connections`, `publishing_identities`, `oauth_states` | Unique (business, external ad account). Record name, timezone, currency, granted scopes, Facebook Page eligibility, connection state, encrypted token reference and expiry. Bind one-time expiring OAuth state to initiating user, business, redirect and operation. An OAuth discovery session may return several candidate accounts, but consumes slots only on confirmed association. |
| `occasions`, `business_occasions`, `occasion_overrides` | Global curated rule, region, calendar method/version and year. Business-owned custom occasions and local-date overrides win over shared estimate for that business only. Unique alert by business/occasion occurrence/type. |
| `campaigns`, `plan_versions`, `stage_runs`, `approvals` | Campaign belongs to a business, snapshots its brand version and links to selected account, current lifecycle and active revision. Plan records objective, audience, product references, presentation mode, Facebook Feed placement, budget, timeline and cadence. A gate decision references scope, content fingerprint, expected revision, actor, role at decision and timestamp. Keep superseded approvals for audit. |
| `assets`, `fittings`, `creative_items`, `creative_versions`, `reviews`, `packages` | Private object key, content hash, decoded metadata, source/licensing or model-upload consent attestation and generation lineage. Fitting references exact model + product versions. Product-only references its product asset directly. Each version tracks lineage, prompt/model/policy version, manual vs generated origin, outputs and chosen treatment. Reviews bind to item version + brief + placement rules, with score 1–10 and one recommendation. Package binds exact selections, account identities, targeting and schedule. |
| `workflow_runs`, `jobs`, `progress_events`, `notifications`, `outbox`, `inbox_events`, `idempotency_keys`, `audit_log` | Run has tenant, graph version and checkpoint thread ID. Job has kind, attempt, operation key, stage, status, user-visible message and correlation ID. Durable, ordered event sequence per business stream. Unique outbox operation key and provider/event ID. Idempotency stores actor/command/key, request hash and original response reference. Append audited decisions and external effects. LangGraph uses a separate checkpoint schema and pool. |
| `publish_operations`, `publish_steps`, `remote_mappings` | Per package/approval store operation state, campaign/ad set/media/creative/ad mapping, Facebook Feed placement, schedule, attempt history, last readback and provider error. Unique logical step per operation and target. Preserve remote IDs across failure. A reconciliation step can outlive a worker attempt. |
| `insight_snapshots`, `return_scenarios`, `decline_alerts`, `optimization_proposals`, `proposal_targets` | Retain account, resource, granularity, placement or total, period, timezone, currency, query definition, freshness and retrieval time. Deduplicate equivalent imports while preserving provider revisions. Distinguish estimates from observed metrics. Budget proposal binds every affected remote budget and old/new values, snapshot timestamp, cap, expiry, G5 and per-leg readback. |
| `plan_catalog`, `operation_rates`, `subscriptions`, `billing_periods`, `credit_reservations`, `credit_ledger`, `quota_usage` | Global versioned sandbox price/allowance and rate tables. Subscription belongs to business. Monthly grants key on paid billing period, top-up grants key on paid transaction. A reservation owns its quoted rates and source buckets. Append immutable entries for grants, holds, releases, debits and corrections. One grant/debit per logical event. Slot checks and account associations serialize on business usage. |

Index membership lookups, campaign list by business/status/update time, resource version history, available outbox jobs, expired leases, waiting approvals, pending Meta reconciliation and Insight windows by business/account/resource. Store currency with every amount, integer minor units with an explicit currency exponent for budgets and spend, decimal arithmetic for ratios and prices, and the original provider value for reconciliation. Store schedule instant plus source timezone and local date/time. Reject ambiguous or nonexistent daylight-saving times until the merchant selects a valid instant.

## API surface

Proposed prefix is `/v1`. In the table, `/campaigns/{campaign_id}` is shortened to **C**. Resolve business scope from the verified session. Create and mutation routes accept a typed body. Generate TypeScript request and response types from FastAPI OpenAPI. Return `202 {job_id, operation_id, status_url}` when durable work is accepted. Return `201` on a new synchronous resource and `200` on retrieval or an exact replay as described by the operation.

| Entry points | Command or query contract | Key checks |
| --- | --- | --- |
| `GET /me`, `GET /workspace`, `GET /members`, `POST /invitations`, `PATCH /members/{id}`, `DELETE /members/{id}` | Return local identity, active business and capabilities, aggregated dashboard or team. Delegate membership mutations to Clerk and reconcile local mirror. | Verify active org. Owner manages roles and invitations. Use explicit recovery for last-owner changes. |
| `GET/PUT /brand`, `POST /brand/references/refresh`, `GET /occasions`, `POST /occasions`, `PUT /occasions/{id}/override` | Brand with save state/version. Queue optional public retrieval. Return regional occurrences with provenance, local days remaining and override status. | Enforce three-reference cap and tenant-filtered retrieval. Calculate 14-day alert using business local date. |
| `POST /meta/connect`, `GET /callbacks/meta`, `GET /meta/discoveries/{id}/accounts`, `POST /meta/connections`, `GET /meta/connections`, `POST /meta/connections/{id}/reconnect`, `DELETE /meta/connections/{id}` | Start state-bound redirect, exchange code server-side, present candidates, then associate an eligible account. Return connection metadata, identities and capabilities, including Facebook Feed eligibility. | Owner. Verify revocation, OAuth state and current membership at callback, grants and quotas on association. Preserve historical mapping after disconnect. |
| `POST /campaigns`, `GET /campaigns`, `GET/PATCH C`, `POST C/plans`, `PATCH C/plans/{version}` | Create draft with immutable brand snapshot, return paginated desk/detail, edit state-eligible fields, generate or revise plan. Guided and fast launch use the same validation/approval command. | Require all FR-017 inputs and reserve the campaign slot in the draft creation transaction. Fast launch suggests editable values. Validate inputs before issuing generation. |
| `POST /assets/upload-intents`, `POST /assets/{id}/complete`, `GET /assets/{id}/view` | Server allocates tenant-scoped private key and short-lived upload target. Validate uploaded bytes and metadata before use. Issue short-lived preview URLs after authorization. | Accept documented JPG/PNG input, initial 10 MB per file default, byte/decode and pixel limits. Retain original and derived renditions separately. Strip private metadata from published files. |
| `POST C/models`, `POST C/fittings`, `PUT C/creative-input`, `POST C/generations`, `POST C/items/{item_id}/versions`, `POST C/items/{item_id}/restore`, `PUT C/selections` | Generate/select model, start fit, select fit or product reference, generate sets, edit/regenerate/restore a single item and choose its version. | Verify G1 for studio. Require both exact inputs and accepted result on model path. Invalidate dependencies if mode/input changes. Quote/reserve eligible work once, re-review revised selection. |
| `GET C/reviews`, `POST C/reviews/{review_id}/recommendation`, `POST C/packages`, `GET C/packages/{package_id}/previews`, `POST C/decisions` | Accept/reject item advice, build checked package, fetch the Facebook Feed preview. Decisions carry gate, action, target ID, expected version/fingerprint. G3, G4 and G5 enqueue their authorized effects. | All selected versions current and reviewed. Enforce gate-specific role, entitlement, target and fingerprint. Persist decision and enqueue intent atomically. |
| `GET C/publish-operations/{operation_id}`, `POST C/publish-operations/{operation_id}/retry` | Return per-step IDs, attempted work, recoverability and readback. Retry incomplete eligible steps after remote reconciliation. | Owner for spend-affecting retry. Never replay a completed create or guess the outcome of an ambiguous remote write. |
| `GET C/insights`, `PUT C/return-scenario`, `GET C/recommendations`, `POST C/replacements`, `POST /budget-proposals`, `GET /budget-proposals/{id}` | Return range, level, breakdown and availability. Save explicit units, price and margin for a dated scenario. Generate replacement for a target or build comparable before/after budget rows. Submit G4/G5 via the decision endpoint on the initiating campaign and bind all target IDs. | Isolate scenarios from optimization evidence. Enforce tenant across all targets, same currency, objective, period and budget unit. |
| `GET /jobs/{id}`, `GET /events`, `GET /notifications`, `PATCH /notifications/{id}` | Show state, attempt and next action. SSE resumes from last event ID and falls back to an authorized status read after a gap. Mark notices read for the current recipient. | A fetch-based SSE client can send bearer headers, refresh credentials and resume on disconnect. Avoid secrets in URL query parameters. Revalidate access on reconnect and expire live streams on logout/org change. |
| `GET /billing/plans`, `GET /billing/rates`, `GET /billing/usage`, `POST /billing/checkout`, `POST /billing/top-ups`, `POST /billing/portal`, `POST /webhooks/clerk`, `POST /webhooks/paddle` | Return usage and entitlement projections. Create short-lived owner handoff for subscription/top-up/portal. Dedicated public webhook handlers verify raw-body signature and persist to inbox before acknowledgement. | Validate sandbox IDs and internal business correlation server-side, dedupe deliveries and paid transactions. Webhook retries and out-of-order delivery must converge. [Paddle webhooks](https://developer.paddle.com/webhooks/about/how-webhooks-work/) |

**Example** — an Owner submits `POST /v1/campaigns/c1/decisions` with a session bearer, `Idempotency-Key: launch-17` and `{"gate":"G3","action":"approve","target_id":"pkg17","expected_version":4,"fingerprint":"<server-issued digest>"}`. The API reloads pkg17 and verifies its digest and inputs, records the approval/outbox intent, and returns the operation reference. A second click with the same key returns that operation. A changed body under the same key or a stale package returns a conflict. The client retrieves the latest preview for a new decision.

Use predictable machine-readable errors with `code`, safe `message`, `request_id`, optional field errors and current version where appropriate. Distinguish `401` expired session, `403` forbidden capability/read-only, `404` inaccessible resource, `409` stale state/idempotency/quota conflict, `422` invalid input and `429` rate limit. Report provider failures against the accepted operation using safe messages and retry guidance. Every failure has this one shape, also those of the framework (28 December 2026): `404 not_found` and `405 method_not_allowed` for an address that does not exist, `413 too_large` for a body over 1 MiB (`MAX_BODY_BYTES`; photos go straight to storage), `503 temporarily_unavailable` with `Retry-After: 2` when the database gives no connection or no answer in time (the website asks a read once more after that wait, and never repeats a command), and `500 unexpected_error` for a fault of ours. Only the log holds the cause. A caller that hangs up while its body is read is logged as `499` and gets nothing. Cache authenticated responses only under their full tenant and access scope.

## Brand profile contract (FR-016–020)

`GET /v1/brand` returns `{fields, setup_state, return_step, missing_fields, is_complete, revision, version, can_edit, updated_at}`. `fields` holds `brand_name`, `fashion_category`, `product_description`, `target_audience`, `primary_market`, `copy_language` (`english`, `urdu`, `roman_urdu`), `brand_voice`, `visual_treatment` (`studio`, `lifestyle`, `promotional`), `accent_color` (`#RRGGBB`) and `monthly_budget` (decimal, currency from the launch configuration). A business with no saved profile returns `setup_state: not_started`, `revision: 0` and its name in `brand_name`.

`PUT /v1/brand` takes `{fields (partial), action: save | skip | finish, return_step (1–4), expected_revision}`. A blank text value clears a field. `skip` stores the draft as `deferred` with the resume step. `finish` requires every field in `missing_fields` to be present (the accent color stays optional) and sets `complete`; a complete profile rejects any save that would remove a required value. Owner and Editor may write, and the first save needs `expected_revision: 0`. The update is a compare-and-set on `revision`, so two concurrent saves cannot both win. A save that changes content increments `version` and appends an immutable `brand_versions` snapshot, which a campaign will reference when it is created (FR-020). Every save writes an `audit_log` row.

Errors use the standard envelope. `field_errors` maps a field to its message for 422 `incomplete` and `invalid_input`. A 409 `stale_revision` carries `current_revision`.

## Competitor references and jobs (FR-018, FR-021–023)

These replace `POST /brand/references/refresh` in the API surface table.

**`GET /v1/brand/references`** (any member) returns `{references, max_references: 3, can_edit}`. Each reference has `id`, `url`, `position` (1–3), `status` (`pending`, `ready` or `failed`), `failure_reason`, `failure_message`, `retrieved_at`, `job_id` and, when ready, a short `excerpt`. The possible `failure_reason` values are `timeout`, `unreachable`, `blocked_address`, `robots_disallowed`, `not_html`, `too_little_text`, `http_error` and `too_large` (only on rows from before D57). `too_little_text` means under 300 characters, and its message asks for a more specific link. The stored text leaves out menus, headers, footers and dialogs, unless the page has almost nothing else. `reference_documents.fetcher_version` says which reader wrote a text: `public-web/2` since D57. Raise it whenever the same page would give different text.

**`PUT /v1/brand/references`** (Owner or Editor) takes `{urls}` with at most three entries and replaces the whole set. Before the limit is checked, URLs are normalized: the default scheme is `https`, the host is lowercased and the fragment dropped. Duplicates collapse.
- An unchanged URL keeps its row and status.
- A new URL is inserted as `pending` and queues one retrieval job.
- A missing URL is soft-removed.
- **Errors.** A fourth URL returns 422 `invalid_input`. A non-public or malformed URL returns 422 `invalid_url` with `field_errors["urls.<i>"]`. A Viewer gets 403. A concurrent overflow caught by the database returns 409 `too_many`.

**`POST /v1/brand/references/{id}/retry`** (Owner or Editor) works only from `failed`, otherwise 409 `not_retryable`. An unknown ID or another business's ID returns 404.

**`GET /v1/jobs/{id}`** (any member) returns `{id, kind, status, attempt, description, user_message, created_at, finished_at}`. A job of another business returns 404.

**Retrieval path:**
1. The save transaction writes the site, a `jobs` row and an `outbox` row with the operation key `brand.retrieve_reference:<site>:<job>`.
2. The relay claims the row and sends it to the `batch` pool.
3. The worker marks the job `running`, ignores a job that is already finished (replays), and fetches outside any transaction.
4. In one transaction the worker then either appends a `reference_documents` row (final URL, title, text of at most 20,000 characters, SHA-256, fetcher version) and sets the site to `ready`, or sets `failed` with a reason.
5. `progress_events` records the start and finish.

**Brand context.** `PostgresBrandContextReader.load(business_id, version=None)` gives workers the brand version snapshot plus the latest document of each current `ready` site. Competitor text is marked `untrusted` and must stay in a data-only prompt section. Pending and failed sites are absent.

## Platform core (P1b · FR-004, FR-005, FR-119–128, FR-136–138 foundations)

**Guards on every command route.** Checks run in this order, before the handler reads data:
1. Session.
2. Rate budget: 429 `rate_limited` with `Retry-After`.
3. Capability: 403 `forbidden`.
4. Billing write mode: 403 `read_only`.

`api/tests/security/test_endpoint_matrix.py` holds each route's declared policy and fails on drift. Commands that create effects take an `Idempotency-Key` header:
- A missing or malformed key returns 400 `idempotency_key_required`.
- A repeat of the same request replays the stored status and body, with `Idempotent-Replayed: true`.
- The same key with a different body returns 409 `idempotency_conflict`.
- A repeat while the first request is still running returns 409 `idempotency_in_progress` with `Retry-After: 2`. A run silent for 2 minutes can be taken over.
- Definite refusals (4xx) are stored and replayed. Server errors free the key.
- Keys live 24 hours, and the scheduler purges them hourly.

Billing errors from the definer functions map as follows:

| SQLSTATE | Response |
| --- | --- |
| AD001 | 402 `insufficient_credits` |
| AD002 | 409 `operation_unavailable` |
| AD003 | 403 `read_only` |
| AD004 | 409 `no_capacity` |

**Endpoints:**
- **`GET /v1/workspace`** (any member) returns `business_id`, `business_name`, `user_id`, `role`, `capabilities`, `usage`, `unread_notifications` and `last_event_id`. `usage` is the same shape as below.
- **`GET /v1/billing/usage`** (any member) returns `plan{code, name, source, write_mode}`, `campaign_slots`, `campaign_slots_used`, `connected_accounts`, `connected_accounts_used`, `monthly_credits`, `monthly_credits_granted` (every monthly credit this month was given, so "used" is granted minus left) and `top_up_credits`. `source` is `test_override`, `subscription` or `none`. It also returns `subscription` (null without one: `status`, `current_period_end`, `next_billed_at`, `scheduled_change` of `cancel|pause|resume`, `scheduled_change_at`, `renewal_failed_at`, and `waiting_plan {code, name, starts_at}` for a smaller plan that starts at the renewal; null when none waits or a cancellation is scheduled) and `upgrade {kind: none|next|highest|subscribe, plan_code, reached[]}`, where `reached` lists the limits used up in the order `campaign_slots`, `connected_accounts`, `credits` (FR-140).

**Paddle sandbox billing (D52):**
- **`GET /v1/billing/plans`** (any member) lists the active catalog: `code`, `name`, `kind` (`subscription|top_up`), `price_minor`, `currency` (both null until the real sandbox catalog exists), `monthly_credits`, `top_up_credits`, `campaign_slots`, `connected_accounts`, `tier_rank`.
- **`GET /v1/billing/rates`** (any member, read bucket) returns `{rates: [{operation, credits, rate_version}]}`, one row per operation with its rate in force, chosen by the same rule as `reserve_credits` (latest version whose `effective_from` has passed and that is not retired). `credits` 0 is free. 503 `billing_unavailable` when the quote store is not configured.
- **Balances (D52 hardening).** `credit_balances.monthly_available` counts the latest billing period only while its subscription is not `canceled` (`adaura.spendable_period(business)`, also used by `reserve_credits`); after a cancellation the period's leftovers are written off as `expiry` rows keyed `expiry:<period>:canceled`. `credit_balances.monthly_granted` is the sum the period was given. An upgrade during a paid period grants `adaura.upgrade_credits(from, to, start, end, at)`, the difference in monthly credits times the share of the month left at Paddle's `updated_at`, keyed `upgrade:<period>:<plan>`, and moves the period's `plan_id` to the new plan.
- **Effective plan (25 December 2026).** `adaura.effective_plan(subscription)` is the plan the running period was paid at while that plan is bigger than the subscription's, otherwise the subscription's plan. `current_entitlement()` uses it, so limits drop only at the renewal.
- **`POST /v1/billing/checkout {plan_code}`** (Owner, idempotent, allowed while read-only) returns 201 `{checkout_id, transaction_id, plan_code, kind}`. The API finds or creates the Paddle customer from the Owner's email, records a `checkout_sessions` row, and creates the Paddle transaction with the catalog price and `custom_data {adaura_business_id, adaura_checkout_id}`. The browser opens Paddle.js with the transaction ID only. Asking again for the same plan reuses the open session; another plan expires it.
  - **Errors.** 404 `plan_not_found`, 409 `subscription_exists` (change plans with `/v1/billing/plan-change`), 409 `checkout_in_progress` with `Retry-After: 2` (a concurrent checkout), 409 `owner_email_missing`, 503 `billing_unavailable` with `Retry-After: 5` (Paddle or the key unavailable; the session is expired, nothing is left open).
- **`POST /v1/billing/top-ups {code}`** (Owner, idempotent, allowed while read-only) is the same for a `top_up` catalog code. 409 `no_subscription` without an open subscription.
- **`GET /v1/billing/plan-change?plan_code=`** (Owner, read bucket) shows a change without making it: `kind` (`upgrade|downgrade|keep`), `plan_code`, `plan_name`, `starts_at` (null means now), `due_now_minor` and `currency` (Paddle's preview, tax included), `price_minor`, `monthly_credits`, `credits_added`, `renews_at`, `over_limits` (`campaign_slots|connected_accounts` already above the chosen plan's limits; a warning only).
- **`POST /v1/billing/plan-change {plan_code, kind}`** (Owner, idempotent) sends the change to Paddle and returns 200 `{kind, plan_code, starts_at}`. `kind` is the one the Owner was shown. It changes nothing in AdAura: the verified webhook does. An upgrade is `prorated_immediately` with `on_payment_failure: prevent_change`; `downgrade` and `keep` are `do_not_bill`. The call waits up to 30 s and is never retried; after a lost answer the subscription is read back.
  - **Errors (both).** 404 `plan_not_found`; 409 `no_subscription`, `plan_unchanged`, `payment_needed` (past due or paused), `downgrade_waiting` (keep the current plan before a bigger upgrade), `plan_ending` (a smaller plan cannot start after a scheduled end; an upgrade is allowed), `test_plan_active` (operator override), `change_in_progress` (Paddle's price differs from ours, or Paddle is still processing), `too_close_to_renewal` (Paddle locks the last 30 minutes and refuses charges under about USD 0.70); 503 `billing_unavailable` with `Retry-After: 5`. **POST only:** 402 `payment_declined`; 409 `plan_change_outdated` (the month ended since the preview, so the kind changed).
- **`POST /v1/billing/portal`** (Owner, allowed while read-only) returns `{url}`, a short-lived Paddle portal link scoped to the business's subscription. 409 `no_billing_account` before the first checkout.
- **`POST /v1/webhooks/paddle`** (no session, no user rate limit) verifies `Paddle-Signature` (`ts=…;h1=…`, HMAC-SHA256 of `ts:raw_body`, several `h1` accepted for secret rotation, 300 s tolerance) before parsing, then calls `receive_paddle_event`, which saves the inbox row and queues `billing.process_paddle_event` through the outbox in one transaction. 200 for a new or repeated event; 400 `signature_invalid` for a bad signature; 400 `event_invalid` for a signed body without an `evt_` or `ntfsimevt_` (sandbox simulation) ID or a readable `occurred_at`; 503 `webhooks_unavailable` without a secret.
- **Processing.** The batch worker records each inbox row's `outcome`: `applied`, `ignored` (nothing to do or already applied), `unmatched` (no checkout of that business, or a subscription Paddle answers 404 for, such as a simulation's sample ID: never retried), `conflict` (a second open subscription) or `failed` (after 5 attempts). Grants key on Paddle IDs (`period:txn`, `topup:txn`, `refund:adj`, `upgrade:period:plan`). Tables: `paddle_customers`, `checkout_sessions` (one open subscription checkout per business), and `subscriptions.scheduled_change`, `scheduled_change_at`, `next_billed_at` (migration `20261215190553_billing_sync`).
- **A paid month reads Paddle first.** `paid_period` asks Paddle for the subscription before it opens a month, so a renewal that arrives before the plan change is granted at the right plan. While Paddle does not answer, the event is tried again.
- **`GET /v1/invitations`** (Owner) lists invitations whose state is `pending`, `accepted`, `revoked` or `expired`. Accepted and expired are derived (D24).
- **`POST /v1/invitations`** (Owner, writable, idempotent) takes `{email, role}` and returns 201 `{invitation}`.
  - **Errors.** 422 `invalid_email`, 409 `already_member`, 409 `already_invited`, and 502 `provider_unavailable` when Clerk fails. On a Clerk failure the reservation is revoked.
- **`DELETE /v1/invitations/{id}`** (Owner) revokes the Clerk invitation, then the local row. A non-pending or foreign invitation returns 404.
- **`DELETE /v1/members/{id}?expected_revision=n`** (Owner) removes the member in Clerk, then mirrors the removal through `project_clerk_membership`.
  - **Errors.** 409 `stale_revision`, 409 `last_owner` and 404 for an unknown or foreign member.
- **`GET /v1/notifications?unread_only&limit≤100`** returns the caller's own notifications. **`PATCH /v1/notifications/{id}`** takes `{read: true}`; another person's notification returns 404.
- **`GET /v1/events`** is a `text/event-stream` (D24).
  - **Replay.** The stream starts with `retry: 2000`, then replays `event: progress` frames with `id` equal to the per-business `sequence`, starting after `Last-Event-ID` (or `?after=`). With no cursor it starts at the current end.
  - **Reset.** A cursor past the end gets `event: reset` with `{last_event_id}`; the client reloads its state.
  - **Keeping current.** A Redis wakeup on `{prefix}:events:{business}` triggers an early read, with a 2 s poll as fallback, so a lost wakeup only delays an event. A `: keep-alive` comment is sent every 15 s.
  - **Closing.** On lost membership the stream sends `event: closed` with `{reason: membership_ended}`. After 225 seconds (`ADAURA_STREAM_MAX_SECONDS`) it sends `{reason: reconnect}`.
  - **Limits.** At most 5 streams per user; a 6th gets 429 `too_many_streams`.

**Durable task runtime (`adaura.workers.runtime.run_durable`).**
- **Claiming.** A job is claimed with a fresh `lease_token`. A finished job, or a live lease held by another attempt, is a duplicate and does nothing.
- **Leases.** A heartbeat runs every lease/3, with a 5 minute default. If the lease is lost, the body is cancelled, and finishing with a stale token writes nothing. A worker that is killed keeps its claim until the lease ends, at most 5 minutes after its last heartbeat; `reconcile_jobs` then queues the job again, so recovery takes up to about 6 minutes and the job's attempt number goes up by one.
- **Failure handling.** Failures are classified with `FailureClass`:
  - A transient or rate-limited failure with attempts left is retried through the outbox (key `{op}:retry:{n}`). The delay is full-jitter backoff that honours `retry_after`.
  - Anything else, or the last attempt, fails the job and notifies whoever started it.
  - When retries run out, the attempt also writes a `dead_letters` row with reason `attempts_exhausted`. The same happens when the worker died on the last try (`requeue_stalled`): the member gets the notice, the row is kept, and the log line `work_lost reason=… task=… id=…` reaches the owner through the `billing-inbox` alert. Code that gives work up for good must call `report_lost_work` (`workers/health.py`).
  - Notices are in plain words. A new kind of job needs its titles in `TITLES` (`domain/campaigns/notifications.py`); `test_notices.py` fails without them and refuses internal words such as "job" or "task".
- **Scheduler.** `python -m adaura.workers.scheduler` holds the `scheduler` lease (30 s TTL) and is the only process that runs the outbox relay and the periodic ticks: `reconcile_jobs` every 60 s (`stalled_jobs`: an expired lease, or not started within 10 minutes) and `purge_keys` hourly. The ticks run beside the relay and the lease renewal, never in front of them (D54). A new tick must be safe to repeat and to interrupt, and may use only one connection at a time.
- **Outbox.** Each relay pass claims rows with a 30 s lock. A failed send backs off `2^attempts` seconds, capped at 5 minutes. A row is dead-lettered after `max_attempts` (default 10), or immediately for an unknown task, and only once. **A new task needs a line in `ROUTES` (`workers/relay.py`)**, or its work is thrown away as unknown; `test_worker_hardening.py` compares that list with every task the workers know.

**Credits and slots.** Runtime roles cannot write `credit_ledger`, `credit_reservations` or `quota_usage` directly. Workers call:
- `reserve_credits(op_key, operation, job, actor)`. It holds credits idempotently per key, monthly credits first, and returns null for a free operation.
- `settle_credits(reservation, charge)`. It releases each hold to its own bucket and debits only what was delivered.
- `allocate_slot(kind)` and `release_slot(kind)`.

All of them serialize on the business's `quota_usage` row.

## Campaign records (P2.1 · FR-020, FR-024, FR-030, FR-032, FR-092, FR-093, FR-095)

**Table `adaura.campaigns`.**
- Fields: name, objective (`awareness`, `traffic`, `engagement`, `sales`; D25), product name and optional description, and presentation mode (`on_model`, `product_only`).
- State: `status` (the 11 lifecycle states), `stage`, `revision`, and `created_by`/`updated_by` memberships.
- Brand snapshot: `brand_version_id` is fixed at creation through a composite foreign key `(business_id, brand_version_id)`. A later brand edit reaches only campaigns created after it (FR-020).

**Creation.** `POST /v1/campaigns` needs `Idempotency-Key` and an Owner or Editor in full write mode. One transaction:
1. Reads the business's current brand version. If setup is not complete, it returns 409 `brand_incomplete`.
2. Takes a campaign slot through `allocate_slot`. If no slot is free, it returns 409 `no_capacity`.
3. Inserts the Draft and writes the audit row. A trigger records the first status-history row.

A billing refusal is stored for the key, so a repeat replays it.

**Reads.**
- `GET /v1/campaigns` returns newest change first. It filters by `status` and pages with an opaque cursor over `(updated_at, id)`, up to 100 per page. A malformed cursor returns 422 `invalid_cursor`.
- Each campaign in the list and the detail has `planned` (`starts_on`, `ends_on`, `total_minor`, `currency` and `source`: `plan` or `brief`; null when nothing is known) and `picture_asset_id`: the selected picture, or the main product photo (D65).
- The detail also has the brief's `audience`, `starts_on`, `days`, `budget_minor`, `budget_kind` and `currency`, with `wishes_saved_at`, the time any of them last changed (D63).
- `GET /v1/campaigns/{id}` adds the brand version, the status history, `editable_fields` and `can_edit`. A foreign ID returns 404, the same as an unknown one.
- `GET /v1/campaigns/prefill` (Owner, Editor) suggests fast-launch values (FR-032) and saves nothing:
  - From the brand: the name (`{brand} {Month YYYY}`) and the product description.
  - From the latest campaign: objective, product and mode.
  - It also returns `sources` per field and `brand_complete`.

**Edits.** `PATCH /v1/campaigns/{id}` changes only the fields sent and requires `expected_revision`. The check order is:
1. Role: 403 `forbidden`.
2. Revision: 409 `stale_revision` with `current_revision`.
3. A cleared required field: 422 `required`.
4. An unknown value: 422 `invalid_value`.
5. A field the status does not allow: 409 `not_editable` with `status` and `field_errors`.

Which fields each status allows (FR-095):
- **Draft and Review:** every field. A material change in Review returns the campaign to Draft.
- **After Review:** only the name.
- **Completed:** nothing.

The audience, start date, days (1 to 90) and budget can be sent on create and edit. They are not material: they never return the campaign to Draft or withdraw an approval (D63). A budget needs its amount, kind and currency together.

An unchanged edit writes nothing.

**Deletion (FR-141, D66).** Owner or Editor. `can_delete` on the campaign detail says whether the member's role allows it.
- `GET /v1/campaigns/{id}/deletion` answers `{blocked_by, counts_until, revision}`: what deleting would do now. `blocked_by` is `campaign_live`, `work_in_progress` or null. `counts_until` is null when the place is free at once. Show this before asking for the decision.
- `DELETE /v1/campaigns/{id}?expected_revision=` deletes it and answers `{counts_until}`. Errors: 404 `not_found`, also when it is deleted already, so a client that lost the answer may treat a repeat as done; 409 `stale_revision`, `campaign_live` or `work_in_progress`.
- Both use `adaura.campaign_deletion()`, so the preview and the command cannot disagree. `delete_campaign()` locks the campaign first, as every command that starts paid work does.
- A deleted campaign is hidden from `adaura_api` by the `campaigns_in_context` policy. Workers and definer functions still see it. A new definer function that reads campaigns for a customer must check `deleted_at` itself.
- `campaign_slots_used` in `GET /v1/billing/usage` includes deleted campaigns that still count (`campaign_slots_in_use()`). `quota_usage.campaign_slots_used` holds only the ones that exist.
- The audit log records `campaign.deleted` with `counts_until`.

**Database guards.** The API role may insert and update only the listed columns. It cannot delete, change the business or brand version, or write history.
- **Insert trigger:** `guard_campaign_write` takes the creator from the transaction context. It sets the revision and timestamps on insert.
- **Update trigger:** it refuses a status move outside `campaign_transition_allowed`, which is the same table as `domain/campaigns/lifecycle.py` and is checked by a unit test.
- **Status history:** `record_campaign_status` appends a history row for every status change and releases the slot on Completed (D5).

## Occasion calendar (P2.2 · FR-033–038, groundwork for FR-039 · D6, D27, D28)

**Catalog.** `adaura.occasions` is shared and read-only for the runtime roles. It stores date rules, and `domain/planning/occasions.py` turns them into dated occurrences for a window. The rule kinds are:
- `fixed`: a month and day.
- `nth_weekday`: for example, the second Sunday of May.
- `lunar`: the tabular `islamic-civil` calendar with the Friday epoch (D6), in `domain/planning/lunar.py`. Its fixture is 1 Shawwal 1447 = 20 March 2026.
- `maintained`: dates listed per year, for calendars that cannot be calculated here, such as Diwali and Holi.
- `season`: a recurring range, which may cross the new year.

Each lunar occurrence is keyed by its Hijri year (`1447`); every other occurrence by its Gregorian year. The v1 catalog has 18 entries (D27).

**Business settings (D28).** `business_settings` holds the region (`PK`, `IN`, `BD`) and an IANA timezone.
- Without a row, the business uses PK and `Asia/Karachi` at revision 0.
- `PATCH /v1/business` (Owner) compares `expected_revision`.
- A trigger checks the timezone against `pg_timezone_names` and takes the actor from the transaction context.

**Reading.** `GET /v1/occasions` takes `from`, `to` and an optional `region`.
- **Window:** at most 400 days. A bad window returns 422 `invalid_window`.
- **Today:** the business's local date. Days remaining are 0 on the day, and a range in progress is `ongoing`.
- **Timing advice (FR-037):** deterministic, with a suggested start, ads per week and tone. The phases are "Set the direction", then "Build momentum" in the final week, then "Occasion day". The plan is `compressed` when the lead time has already passed.
- **Hashtags:** the occasion's own tags plus one brand tag, which is groundwork for FR-039.

**Writes (Owner, Editor).**
- **Custom occasions** (`business_occasions`) are limited to 200 per business, with creates serialized per business. A range spans at most 120 days, with up to 5 hashtags.
- **Overrides** (`occasion_overrides`):
  - One per business, occasion and occurrence, at most 3 days from the estimate. A database check enforces the limit as well.
  - Only lunar and maintained occasions can be adjusted.
  - The stored estimate is the server's calculation, never a client value.
- Creates, deletes, overrides and settings changes are written to `audit_log`.

**Alerts (FR-038).** A scheduler tick runs `scan_occasion_alerts` every hour:
1. It walks business IDs through the worker-only `businesses_for_occasion_alerts`.
2. Inside each business's transaction, it finds occurrences starting 0–14 days after that business's local date.
3. It records each one in `occasion_alerts`, which is unique per business, occasion, occurrence and kind.
4. For each new alert, it notifies every active Owner and Editor (`occasion_upcoming`).

Running the scan again sends nothing new. Deleting a custom occasion removes its alerts.

## Planning and G1 (P2.3 · FR-025–031, FR-095 · D29–D31)

**Tables.**
- `plan_versions`: immutable. Each row has a version number per campaign (set by a trigger), `source` (`generated` or `edited`), the plan document, its dates, budget and currency, and a sha256 `fingerprint` of the canonical document. A generated row also records `model`, `prompt_version`, `input_refs` and `job_id`. `placement` is constrained to `facebook_feed`.
- `approvals`: the gate, target version, fingerprint, decision, feedback, the actor, `role_at_decision` and `superseded_at`. A unique index allows one standing approval per campaign and gate.

**Writers.**
- The API inserts edited versions and decisions. Its column grants leave out `model`, `prompt_version` and `job_id`.
- The worker inserts generated versions, which the trigger requires to have no acting user. A redelivered job writes its plan once, because the index is unique on `job_id`.
- `approvals_guard` checks the role (G1/G2: Owner or Editor; G3–G5: Owner), the `plan_review` stage, the latest version and the fingerprint. It raises `AD007` (role) or `AD006` (stale), which the API maps to 403 `forbidden` and 409 `stale_version`.
- A withdrawal (`superseded_at`) is one-way.

**Commands.**

| Route | Who | Behavior |
| --- | --- | --- |
| `POST /v1/campaigns/{id}/plans` | Owner, Editor | 202 with `job_id`. Optional hints: `occasion_id`, `occurrence`, `audience`, `starts_on`, `days`, `budget_minor`, `budget_kind`, `currency`, `notes`. Needs `Idempotency-Key`. Allowed from `brief` or `plan_review`, or from `planning` when the previous job has ended. In one transaction it locks the campaign, enqueues an interactive `planning.generate` job, holds one credit under `plan.generate:{job}` and sets the stage to `planning`. Errors: 409 `plan_in_progress`, 409 `not_plannable` with `stage`, 422 `unknown_occasion`, 402 `insufficient_credits`, 403 `read_only`. The planner keeps the asked start (tomorrow at the earliest), days and budget; a draft that misses them, comes back in another currency, or writes money in minor units, is asked for once more (D69). `currency` is USD when it is left out; a revised plan keeps the currency of the one before (D72). |
| `GET /v1/campaigns/{id}/plans` | Any member | Versions, newest first (up to 50), and the decisions on them, with `standing`. |
| `GET /v1/campaigns/{id}/plans/{version}` | Any member | The plan in full: dates, `days`, budget and `total_minor`, phases, hashtags, occasion, rationale, `fingerprint` and `input_refs`. |
| `PATCH /v1/campaigns/{id}/plans/{version}` | Owner, Editor | Edits the latest version while the campaign is in `plan_review`. The editable fields are audience, key message, tone, dates, budget, phases and hashtags. The result is validated and stored as a new `edited` version; an unchanged result returns the current one. Errors: 409 `stale_version` with `current_version`, 409 `not_reviewable`, 422 `invalid_plan` with `field_errors`. |
| `POST /v1/campaigns/{id}/decisions` | Owner, Editor (G1) | `{gate, target_version, fingerprint, decision, feedback}`. Needs `Idempotency-Key`. `approved` sets the stage to `creative_input`; `rejected` holds a credit and sets it to `planning`. Either way a `planning.resume` job continues the thread. Gates other than G1 return 409 `gate_unavailable` until their milestones. |

`GET /v1/campaigns/{id}` adds `guide`: each stage with its explanation, required inputs and state, plus the next action (FR-031).

**Worker (`adaura.planning.advance`, interactive pool, 3 attempts).** The campaign's planning thread is a `workflow_runs` row with LangGraph checkpoints in `adaura_checkpoint` (D31). The graph is `plan_brief → gate_g1 → awaiting_creative_input`; a rejection or a new request loops back to `plan_brief`.
- **Inputs.** The draft reads the campaign, its brand snapshot version, the latest text of competitor references, the business's local date and region, the occasion occurrence (lead time, tone, hashtags), reviewer feedback and the previous plan. All text goes to the model in data-only sections.
- **Charging.** The job closes in one transaction with the charge and the stage. It charges one credit if it stored a plan, otherwise 0, and moves `planning → plan_review`.
- **Failure.** Throttling and transient errors retry with backoff. A final failure releases the hold, returns the campaign to where it came from, and puts the thread back at G1 when a reviewable plan exists.

## Product images and creative inputs (P3.1 · FR-040 · D32)

**Storage.** One private bucket, `adaura-private` (10 MB per file, JPEG and PNG only). It has row-level security on and no `storage.objects` policies, so Supabase's own `anon` and `authenticated` roles can do nothing. Only the server reaches files, through the secret key and signed links. The API builds every path from IDs it created:

| File | Path | Served |
| --- | --- | --- |
| Uploaded original | `b/{business}/a/{asset}/original.{jpg\|png}` | Never |
| Checked copy | `b/{business}/a/{asset}/clean.{jpg\|png}` | Signed link, 300 s |
| Preview (JPEG, longest side up to 1024 px) | `b/{business}/a/{asset}/preview.jpg` | Signed link, 300 s |

**Tables.**
- `assets`: `kind` (`product`), `status` (`pending`, `ready` or `rejected`), the declared type and size, `original_key`, and the facts the check sets: `clean_key`, `preview_key`, `content_type`, `byte_size`, `width`, `height`, `sha256`, `original_sha256`, `rejection_reason`, `checked_at`. `job_id` links the check job once.
- `upload_intents`: one per asset. A trigger sets `expires_at` to 10 minutes after creation, and `used_at` is set once.
- `campaign_creative_inputs`: one row per campaign with a `revision` that a trigger raises on every save.
- `campaign_creative_input_images`: the chosen assets with `position` (1–5) and `is_primary`.

**Writers.**
- The API inserts a pending asset and its intent, marks the intent used, links `job_id`, and replaces a campaign's image list. Its column grants leave out `status` and every file fact, so it can never mark an asset ready.
- The worker updates `status` and the file facts of a pending asset, once (a trigger refuses a second decision with `42501`), and deletes abandoned uploads. It cannot insert an asset.
- A trigger refuses an expired or used intent with `AD006`, and a creative-input write on a campaign outside `draft` and `review` with `AD006`.
- A deferred constraint trigger checks at commit that a creative input has 1 to 5 images, each a ready product image of the same business, with exactly one primary.
- `stale_uploads(limit)` is a worker-only definer function that returns IDs and paths for the sweep.

**Commands.**

| Route | Who | Behavior |
| --- | --- | --- |
| `POST /v1/assets/upload-intents` | Owner, Editor | `{content_type, byte_size}`. Needs `Idempotency-Key`. 201 with the pending `asset`, `upload` (`url`, `method` `PUT`, `headers`), `expires_at` and `max_bytes`. The link accepts one new file at that path. Storage refuses a second upload. |
| `POST /v1/assets/{id}/complete` | Owner, Editor | Needs `Idempotency-Key`. Marks the intent used and queues the check in the same transaction: 202 with `job_id`. |
| `GET /v1/assets?status=&limit=` | Any member | Up to 100 uploads, newest first, with `can_upload`. |
| `GET /v1/assets/{id}` | Any member | One upload. `rejection_message` is the plain text for `rejection_reason`. |
| `GET /v1/assets/{id}/view?rendition=preview\|clean` | Any member | `{url, expires_in: 300}` for a ready asset. The link is signed after the caller's row is read under RLS. |
| `GET /v1/campaigns/{id}/creative-input` | Any member | `revision` (0 before the first save), `images`, `primary_asset_id`, `max_images` and `can_edit`. |
| `PUT /v1/campaigns/{id}/creative-input` | Owner, Editor | `{asset_ids, primary_asset_id, expected_revision}`. Replaces the list in the order given under the campaign's row lock and writes the audit event `campaign.creative_input_saved`. |

**Errors.**

| Code | Status | When |
| --- | --- | --- |
| `unsupported_type`, `too_large` | 422 with `field_errors` | The declared type is not `image/jpeg` or `image/png`, or the size is 0 or above 10 MB |
| `not_found` | 404 | An unknown ID, or one that belongs to another business |
| `upload_expired`, `upload_used` | 409 | `complete` after 10 minutes, or a second time with a new key |
| `asset_not_ready` | 409 on `view`, 422 on `PUT creative-input` | The image is pending or rejected |
| `invalid_images`, `invalid_primary` | 422 | Fewer than 1 or more than 5 images, a repeated ID, or a main image outside the list |
| `stale_revision` | 409 | `expected_revision` is not the current revision |
| `content_locked` | 409 | The campaign's status is past Draft and Review |
| `storage_unavailable` | 503 with `Retry-After: 5` | Storage is not configured or did not answer |

**Worker (`adaura.assets.validate_upload`, interactive pool, 3 attempts).** The check trusts only the stored bytes. No transaction is open while it talks to storage or decodes.
1. Download the original with a cap of 10 MB.
2. The first bytes must match the declared type.
3. Read the header and refuse a size outside the limits before decoding: at least 600 px on the shortest side, at most 10,000 px a side and 40 megapixels. Pillow's decompression-bomb limit is set to the same pixel count.
4. Decode the full image, apply the EXIF orientation, convert to 8-bit sRGB, and re-encode. Re-encoding drops EXIF, GPS, XMP and any other metadata. PNG keeps its alpha channel; the preview is flattened to white.
5. Store the clean copy and the preview, then mark the asset `ready` with its size and hashes in the transaction that ends the job.

A bad file ends as `rejected` with one reason, and its original is deleted: `unsupported_type`, `too_large`, `too_small`, `too_many_pixels`, `corrupt` or `missing_upload`. A storage failure is retried; when the attempts run out the asset is rejected as `storage_unavailable`, so the person can upload again and nothing stays pending. Decoding runs in a worker thread, at most `ADAURA_IMAGE_CONCURRENCY` (default 2) at a time, and never in the API process.

**Sweep (`sweep_uploads`, scheduler, every 15 minutes).** It deletes the stored original and forgets the asset of an upload left pending for 24 hours. It deletes the original of a rejected upload once more 3 hours after the decision, after the signed upload link can no longer be used. A row changes only after storage confirms the delete.

**Connection budget.** The session pooler's pool size on the test project is 26. One stack uses at most 13 (`STACK_CONNECTION_LIMIT`): API 3, interactive 3 plus 1 for checkpoints, publish 2, batch 2, scheduler 2. A unit test fails when the configured sizes pass that total. The API keeps all of its connections open and each worker process keeps one, so a request does not wait for a new connection. A connection that rested for more than 30 seconds is tested before it is used. Supabase counts the pool size for each database role, so the API's 3 connections (6 while a release replaces the old API) and the workers' 10 do not share one pool. The live server allows 60 connections in all.

## Trips to the database

Every wait for the database costs one network trip, and the database can be far away (D76). `adapters/postgres.py` and `adapters/tenancy.py` keep the number small. Follow these rules in a new store:

| Work | Use | Trips |
| --- | --- | --- |
| A request that only reads | `tenant_read(pool, member)` | 2, plus 1 for each step that needs an earlier answer |
| A request that changes something | `tenant_transaction(pool, member)` | 2, plus 1 for each statement |
| Several reads that do not need each other's answers, in either of them | `together(conn, first(...), second(...))` | 1 for all of them |

- **A loader sends one statement, then reads its answer** (`fetch_one`, `fetch_all`). A loader that needs two statements at once uses `together` itself, else its second statement misses the trip.
- **Order matters only for locks.** Statements arrive in the order given, so a loader that locks a row goes first.
- **Never write in `tenant_read`.** Its transaction is read only and the database refuses the write.
- **One read per screen.** What a screen's frame or page needs is one store method (`PostgresWorkspaceStore.summary`, `PostgresOccasionStore.page`), not one call per part.
- **Ask only for what the answer needs.** Two prices cost one trip, but a missing price that nobody asked for would refuse the request (`quote_set`).
- `tests/integration/test_trips_cloud.py` counts the trips through a small relay (`tests/fixtures/trips.py`), so a change that adds one fails there and not in the customer's browser.

## Models and fittings (P3.2 · FR-042 · D2, D35, D37, D40)

A campaign in the on-model presentation mode needs three things before content can be generated: a selected model, a main product image, and one accepted fitting made from exactly those two. A product-only campaign skips this step.

**Tables.**
- `fashion_models`: one per business. `source` is `uploaded` or `generated`; `status` is `generating`, `ready` or `failed`. An uploaded model points at a checked `model_photo` asset and carries `consent_statement_version`, `consent_confirmed_by` and `consent_confirmed_at`, which a trigger stamps from the transaction's user. A generated model carries its `description` (`appearance`, `pose`, `direction`), `job_id`, `model`, `prompt_version` and, on failure, `failure_code`. `archived_at` and `files_removed_at` are set once.
- `campaigns.model_id`: the selected model. Setting it raises the campaign's `revision`.
- `campaign_fittings`: `model_id`, `product_asset_id` (the main image when requested), `input_fingerprint`, `status` (`generating`, `generated`, `accepted`, `rejected`, `superseded` or `failed`), `result_asset_id`, `job_id`, `decided_by`, `decided_at` and `revision`. Unique indexes allow one `accepted` and one `generating` fitting per campaign.
- `assets.kind` gains `model_photo` (an upload) and `generated` (written by the worker only, one per job, under `b/{business}/g/{asset}/`). `removed_at` marks an asset whose files were deleted.
- `ai_usage`: one append-only row per model call, including refused and failed calls: `job_id`, `operation_key`, `attempt`, `capability` (`plan`, `image`, `copy`, `review`, `edit`), `provider`, `model`, token counts, `image_count`, `latency_ms`, `outcome`, `estimated_usd_micros` and `price_table_version`.

**Writers.**
- The API inserts a model and archives it, sets `campaigns.model_id`, inserts a fitting request, and moves a fitting `generated → accepted | rejected | superseded` or `accepted → superseded`. A trigger requires an active Owner or Editor for a decision (`AD007`), an editable campaign (`AD006`), and, to accept, that the fitting still matches the campaign's model and main image (`AD006`).
- The worker finishes a generation once: `generating → ready | failed` for a model, `generating → generated | failed | superseded` for a fitting, and only with the generated image its own job made (`23514` otherwise). It inserts usage rows and generated assets. It cannot create a model or a fitting, decide one, or archive.
- Neither role can update or delete `ai_usage`. The API can only read its own business's rows.
- `ai_spend_today()` returns totals only: the business's calls and estimated cost since midnight UTC, and the platform's estimated cost.
- `orphaned_reservations`, `orphaned_generations` and `models_to_purge` are worker-only definer functions that return IDs for the scheduler ticks.

**Fingerprint and supersession.** A fitting's fingerprint is a hash of the model, the model's image and the main product image. Whenever one of those changes (another or no model, another main image, the presentation mode, an archived model), the transaction that makes the change marks the `generated` and `accepted` fittings that no longer match as `superseded`. A fitting still being generated is left to its worker.

**Paid requests (D40).** `POST /v1/models/generate` and `POST /v1/campaigns/{id}/fittings` check in this order and write nothing when refused:

| Order | Check | Refusal |
| --- | --- | --- |
| 1 | The request's own rules | 422 or 409, see below |
| 2 | The business's daily AI caps | 429 `ai_budget_reached` with `Retry-After` and `resets_at` |
| 3 | The platform's daily cap | 503 `ai_paused` with `Retry-After` |
| 4 | The model of that work is switched on (`ADAURA_AI_FASHION_MODEL`, `ADAURA_AI_FITTING`) | 503 `generation_unavailable` |
| 5 | The optional `rate_version` matches the active rate | 409 `quote_changed` with the current `quote` |
| 6 | Credits for the hold | 402 `insufficient_credits` with `required` and `available` |

On success one transaction writes the job with its outbox message, the credit hold under `model.generate:{job}` or `fitting.generate:{job}`, and the row. A 429 or 503 is not stored for the idempotency key, so the same key can be sent again later.

**Commands.** Every write needs `Idempotency-Key` except `PUT …/model`, which is compare-and-set on the campaign revision.

| Route | Who | Behavior |
| --- | --- | --- |
| `GET /v1/models/consent` | Any member | `{statement_version, text}`: the statement a member confirms before using a photo of a person. |
| `POST /v1/models/upload` | Owner, Editor | `{asset_id, display_name, consent: {statement_version, confirmed}}`. The asset must be a ready `model_photo` of this business that no model uses yet. 201 with the model. |
| `POST /v1/models/generate` | Owner, Editor | `{display_name, appearance?, pose, direction, rate_version?}`. `pose` is `standing_front` or `standing_three_quarter`; `direction` is 1–500 characters, `appearance` up to 120. 202 with `{model, job_id}`. |
| `GET /v1/models?include_archived=` | Any member | Up to 200 models, newest first, with `can_edit`. |
| `GET /v1/models/{id}` | Any member | One model with `usable` and, for a failed generation, `failure_message`. |
| `POST /v1/models/{id}/archive` | Owner, Editor | `{expected_revision}`. One way. Supersedes the `generated` and `accepted` fittings made with it on campaigns still in Draft or Review. |
| `PUT /v1/campaigns/{id}/model` | Owner, Editor | `{model_id \| null, expected_revision}`. Returns the same body as `GET …/fittings`. |
| `POST /v1/campaigns/{id}/fittings` | Owner, Editor | `{rate_version?}`. 202 with `{fitting, job_id}`. One fitting can be generating per campaign. |
| `GET /v1/campaigns/{id}/fittings` | Any member | `campaign_revision`, `presentation_mode`, `model`, `primary_asset_id`, up to 50 `fittings` (each with `matches_campaign`), `readiness` (`ready`, `missing`, `accepted_fitting_id`), `can_edit` and `can_decide`. |
| `POST /v1/campaigns/{id}/fittings/{fitting_id}/decision` | Owner, Editor | `{decision: accepted \| rejected, expected_revision}`. Accepting replaces an earlier accepted fitting in the same transaction. |
| `GET /v1/billing/quote?operation=` | Any member | `operation` is `model.generate` or `fitting.generate`. Returns `{operation, credits, rate_version, available, affordable}` and holds nothing. |

The asset routes changed with this slice: `POST /v1/assets/upload-intents` takes an optional `kind` (`product` by default, or `model_photo`), `GET /v1/assets` takes `kind` and lists uploads only unless `kind=generated` is asked for, and an asset whose files were deleted answers 404 `asset_removed` on `view`.

**Errors.**

| Code | Status | When |
| --- | --- | --- |
| `consent_required` | 422 with `field_errors` | The consent is not confirmed, or names another statement version |
| `invalid_name`, `invalid_description` | 422 with `field_errors` | An empty or over-long value, a URL, or a control or zero-width character |
| `asset_not_usable` | 422 | The asset is unknown, not a ready model photo, removed, or already a model |
| `model_not_ready` | 409 | Selecting a model that is generating, failed or archived |
| `already_archived` | 409 | A second archive |
| `not_on_model` | 409 | The campaign is product-only |
| `fitting_inputs_missing` | 409 with `missing` | No usable model or no main product image |
| `fitting_in_progress` | 409 | Another fitting is generating |
| `not_decidable` | 409 | The fitting is still generating or failed |
| `already_decided` | 409 | The fitting was accepted or rejected before |
| `fitting_stale` | 409 | The fitting no longer matches the campaign's model and main image |
| `stale_revision` | 409 | `expected_revision` is not current |
| `content_locked` | 409 | The campaign's status is past Draft and Review |
| `models_unavailable`, `fittings_unavailable`, `billing_unavailable` | 503 | The store is not configured |

**Workers (`adaura.creative.generate_model` and `adaura.creative.generate_fitting`, interactive pool, 3 attempts).** No transaction is open during a storage call, the model call or image work.
1. Load the row. If this job already stored its image, go to step 5.
2. Recheck before any cost: the hold is still held, the business is writable, the daily caps allow a call, and a fitting's inputs still match. A refusal fails the row with a reason and releases the hold.
3. Download the checked copies of the inputs and call the image model once. One `ai_usage` row is written whatever the outcome; a switched-off provider makes no call and writes none.
4. The first returned image that passes the same check as an upload is re-encoded and stored as `clean` and `preview` under `g/`, and the generated asset is recorded in its own transaction. The asset ID comes from the job ID, so a rerun writes the same paths and finds the stored image.
5. One transaction delivers the row, charges the hold in full and ends the job. A fitting whose inputs moved during the call is delivered as `superseded` and charged, because the image was made (D35).

Rate limits, timeouts and storage outages are retried. A refusal, an unusable image or the last failed attempt ends the row as `failed` with `failure_code`, releases the hold and charges nothing. Failure codes: `model_refused`, `model_output_invalid`, `model_unavailable`, `model_rate_limited`, `model_gone`, `generation_unavailable`, `ai_budget_reached`, `ai_paused`, `read_only`, `inputs_changed`, `storage_unavailable`, `attempts_exhausted`.

**Scheduler ticks.**
- `reconcile_holds` (every 5 minutes) marks a model or fitting as `failed` when its job failed without finishing it, and releases a credit hold whose job failed more than five minutes ago. It reads failed jobs only, so a queued, running or retrying job's hold is never touched.
- `purge_models` (daily, only with storage) deletes the files of a model archived more than 30 days ago and marks the asset removed. Fitting results are campaign content and are kept.

**Known limits.** A generated image whose job then fails for good stays as an unreferenced asset with its files. The planner's calls are metered in `ai_usage` too, from this slice on.

## Creative generation (P3.3 · FR-041, FR-043 to FR-047, FR-050 to FR-061 · D33, D34, D36, D39, D40)

**Tables** (migration `20261207062722_creative_generation`, all with `business_id` and RLS):

| Table | Holds | Who writes |
| --- | --- | --- |
| `generation_sets` | One request: the plan version, fitting, brand version and input fingerprint it was made from, `target_visuals` (3 to 5), tones, language, scene, `status` (`running`, `complete`, `partial`, `failed`, `stale`), its current `job_id` and a `revision` | The API creates and reopens; only the worker closes a running set |
| `creative_items` | One slot: `kind` (`visual` or `copy`), `slot`, treatment, `status` (`pending`, `ready`, `failed`, `blocked`), `attempts`, `failure_code`, `current_version_id` | The API creates and resets to pending; the worker delivers |
| `creative_versions` | Append-only content: origin, parent, the image asset with its perceptual hash and size, or the text; overlays, model, prompt version and a unique `operation_key` | The worker only. No role can update or delete |
| `format_checks` | The `facebook_feed.v1` outcome of a version (`passed`, `repaired`, `blocked`) with findings | The worker only |

Generated pictures are `generated` assets under `b/{business}/g/{asset}/…`, served only through the signed view link.

**Endpoints.**

| Route | Roles | Result |
| --- | --- | --- |
| `GET /v1/campaigns/{id}/generations/quote?target_visuals=N` | any member | Lines per operation, credits, balance, `max_affordable_target`, `token`. Holds nothing |
| `POST /v1/campaigns/{id}/generations` | Owner, Editor | 202 with the job and the set. Body: the number of visuals, 1 or 2 tones, an optional scene, the quote token and the campaign's revision |
| `GET /v1/campaigns/{id}/generations` and `/{set}` | any member | Sets with counts; one set with items, current versions, checks, what is missing and the retry price |
| `POST /v1/campaigns/{id}/generations/{set}/retry-missing` | Owner, Editor | 202. Only the slots that delivered nothing, under a new job |
| `POST /v1/campaigns/{id}/generations/{set}/items/{item}/overlays` | Owner, Editor | 202 with the job. Body: kind, percentage or text, and the version the member saw. Free. Since P3.4 it is one of the studio actions below |

Exact field names are in `client/openapi.json`. Writes are idempotent by key and refused in read-only mode. A request is checked in this order and writes nothing when refused: the campaign and its revision (404, 409 `stale_revision`), an approved plan (409 `plan_not_approved`), inputs (409 `inputs_missing`, `fitting_required`), no set running (409 `generation_in_progress`), the daily caps (429 `ai_budget_reached`, 503 `ai_paused`), providers on (503 `generation_unavailable`), the quote token (409 `quote_changed`), the balance (402 `insufficient_credits`). Then, in one transaction: the job, its outbox row, one hold per slot, the set, its items, and stage `generating`. Other refusals: 409 `set_stale`, `content_locked`, `nothing_missing`, `item_not_ready`, `stale_version`; 422 `invalid_request`, `invalid_overlay`, `not_a_visual`.

**The job.** `creative.generate_set` runs on the interactive pool, at most 3 attempts, with a time limit per model call and 10 minutes per attempt.

1. `prepare` refuses when the set is no longer this job's, the business is read-only, or the campaign's inputs no longer match the set's fingerprint.
2. Each pending slot runs beside the others (`ADAURA_CREATIVE_SLOT_CONCURRENCY`, default 2). A slot first reuses a version already stored under its key. Otherwise it checks its hold and the caps, counts an attempt, calls the model with a reduced copy of the product picture (or the accepted fitting), and takes the first image that decodes, fits the format after one repair and is distinct. Delivery is one transaction: the asset, the version, its check, the slot `ready`, the hold charged in full and a progress event. Two slots that finish with the same picture cannot both deliver.
3. The text branch makes one call, and one corrected call when fewer than two variants fit. Variants that read the same count once.
4. Closing is one transaction that locks the campaign and then the set: pending slots become `failed`, the set gets its outcome, every hold still held is released, the stage moves to `content_review` when a visual and a text can be reviewed and back to `creative_input` otherwise, and the job ends. A set whose inputs changed during the run is `stale`: what was delivered stays charged and nothing goes to review.

A rate limit, timeout or storage outage gives the slot's attempt back and retries the job; the thread continues with only the unfinished branches. After the last attempt the set is closed with what it has. Every model call writes one `ai_usage` row.

**Overlay job.** Replaced in P3.4 by the item operation `overlay` on task `adaura.creative.item_render`; see the studio section below. The old task name `creative.render_overlay` no longer exists, and its refusal `stale_version` for a changed campaign now reads `inputs_changed`.

**Scheduler ticks.** `reconcile_holds` also closes a set that is still `running` although its job failed for good, from what it delivered. `purge_history` (daily) deletes checkpoints of runs ended over 30 days ago and progress events older than 30 days.

**Known limits.** The format profile is a fixture until P4 checks Meta's documentation. A delivered set is reviewed, selected from and approved as described under "Reviews, selection and G2" below; `content_approved` is the last stage a campaign reaches until P4. A first request's role is checked at the route; reopening a set is also checked in the database (`AD007`).

## Studio actions and content history (P3.4 push 1 · FR-048, FR-049, FR-062 to FR-065, FR-094 · D38, D43)

Everything a member does to one delivered item is the same thing: an **item operation**. It starts from the version the item shows, runs as a background job, and ends with one new version or a reason. Nothing is overwritten or deleted. The review of each new version, the selection and G2 are in the next section.

**Tables** (migration `20261208114417_item_operations`, with `business_id` and RLS):

| Table or column | Holds | Who writes |
| --- | --- | --- |
| `item_operations` | One action on one item: `action`, `base_version_id` (the version the member saw), `params` (what was asked, as the planner wrote it), `job_id` (unique), `status` (`running`, `done`, `failed`), `attempts` (counted model calls, 0 to 2), `failure_code`, `result_version_id`, `requested_by` | The API inserts as an Owner or Editor; only the worker ends one, once |
| `creative_versions.crop` | The window of the source picture a cropped version shows (`aspect`, `x`, `y`); null is the whole picture | The worker |
| `operation_rates` | `creative.item_regenerate` 2 (existed), new `creative.copy_regenerate` 1 and `creative.item_edit` 2. Sandbox placeholders | Migration |

**One pipeline, seven actions (D43).** The table in `domain/creative/studio.py` is the single source: which action fits which kind of item, the work it means, its price and the origin its version gets.

| Action | Item | Work | Price | Version origin |
| --- | --- | --- | --- | --- |
| `regenerate` | visual | `new_visual`: a new picture from the campaign's inputs | `creative.item_regenerate` 2 | `regenerated` |
| `regenerate` | text | `write_copy`: the text written again, optionally in another tone | `creative.copy_regenerate` 1 | `regenerated` |
| `instruct` | visual | `edit_visual`: the picture changed by a written instruction, with the edit model | `creative.item_edit` 2 | `instructed` |
| `crop` | visual | `crop`: cut by our code to 1:1 or 4:5 around a focus point | free | `cropped` |
| `overlay` | visual | `overlay`: drawn by our code | free | `overlay` |
| `restore` | visual, text | `restore`: an earlier version of the same item brought back as a new one | free | `restored` |
| `edit` | text | `edit_copy`: the member's own text | free | `edited` |
| `recommendation` | either | the work its kind names (`instruct`, `regenerate`, `rewrite`) | as that work | `recommendation` (started by accepting a review's recommendation, see the next section) |

**Endpoints.** `…` is `/v1/campaigns/{id}/generations/{set}/items/{item}`. Every action answers 202 with `operation_id`, `job_id`, `action`, `work`, `credits` (held now) and `dropped`. Writes are idempotent by key, need a writable business and an Owner or Editor.

| Route | Body (besides `expected_version`) | Rate bucket |
| --- | --- | --- |
| `POST …/regenerate` | `rate_version?`; for a text also `tone?` and `guidance?` (what it should say, 3 to 600 characters, no links; D68) | generation |
| `POST …/instruct` | `instruction` (3 to 300 characters, no links), `rate_version?` | generation |
| `POST …/crop` | `aspect` (`1:1`, `4:5`), `focus_x?`, `focus_y?` (shares of the picture, 0 to 1) | free edit |
| `POST …/overlays` | `kind` (`discount`, `limited_offer`, `cta`, `message`, `none`), `percent?`, `text?` (40 characters; a `message` needs it, up to 55), `spot?` (a `message` needs it: `top_left`, `centre`, `bottom_left`). `message` replaces the other kinds and they replace it; `none` takes all text off; 409 `nothing_to_change` when the picture has it already (D70) | free edit |
| `POST …/restore` | `version_id` | free edit |
| `POST …/edit` | any of `primary_text`, `headline`, `description`, `hashtags`, `cta` | free edit |
| `GET …/history` | | read; every member |
| `GET /v1/campaigns/{id}/content-history?cursor&limit` | | read; every member |

The price of a paid action is `GET /v1/billing/quote?operation=creative.item_regenerate|creative.copy_regenerate|creative.item_edit`. The set read (`GET …/generations/{set}`) now gives each item `will_drop` and `operation` (its newest action with status and failure reason), and each version `crop`, `derivative` and `created_by`.

**A request is checked in this order** and writes nothing when refused. All of it happens in one transaction under the campaign, set and item locks:

1. The campaign, set and item exist for this business (404). The campaign is editable (409 `content_locked`), no set is generating (409 `generation_in_progress`), the set is current (409 `set_stale`).
2. The action fits the kind of item (422 `not_a_visual`, `not_a_text`). This is reported before anything about the body.
3. The item: the set delivered something (409 `set_not_delivered`), the item is ready (409 `item_not_ready`), it shows `expected_version` (409 `stale_version`), no other action is running on it (409 `item_in_progress`), it has fewer than 50 versions (409 `too_many_versions`).
4. The action's own values: 422 `invalid_instruction`, `invalid_overlay` (with `fields`), `invalid_edit` (with `findings`, one per Facebook Feed rule broken), `invalid_request` (with `fields`); 409 `nothing_to_change`, `crop_not_possible`, `already_current`; 404 for a version of another item.
5. For a paid action, the same gate as every paid request (D40): daily caps (429 `ai_budget_reached`, 503 `ai_paused`), the model for that work (503 `generation_unavailable`; a new picture needs `ADAURA_AI_VISUAL`, a change to one `ADAURA_AI_EDIT`, a text `ADAURA_AI_COPY`), the quoted rate (409 `quote_changed`), then the balance when the hold is taken (402 `insufficient_credits`).
6. Then: the job with its outbox row, the hold under `creative.item:{job}`, the operation row and an audit row `content.{action}_requested`.

The database repeats the important part as a backstop (`guard_item_operation_insert`): an acting Owner or Editor (`AD007`), an editable campaign and a delivered set (`AD006`), a ready item that shows `base_version_id` and a job that member queued (`23514`), one running operation per item (unique index, `23505`). The route maps these to `forbidden`, `content_locked`, `stale_version` and `item_in_progress`.

**A new set and "retry missing" answer 409 `item_in_progress`** while any operation is running in the campaign, and item actions answer 409 `generation_in_progress` while a set is generating. So a paid result is never thrown away because another job changed the set under it.

**The job.** Kind `creative.item_action`, tasks `adaura.creative.item_generate` (paid works) and `adaura.creative.item_render` (free works), interactive pool, at most 3 job attempts, 75 seconds per model call, 180 seconds per attempt. Both tasks run the same code: `workers/studio.py` is the run loop (rechecks, counted calls, storing, charging, ending) and `workers/studio_makers.py` holds one maker per work, which turns an operation into a checked picture or text with no transaction open. The model calls, metering, uploads and input loading are shared with set generation (`workers/creative_calls.py`). **To add an action:** one row each in `ROUTES`, `WORKS` and `ORIGINS` in `domain/creative/studio.py`, the value in the `action` check of `item_operations` and, for a new origin, in the `origin` check of `creative_versions` (a migration), one maker with its row in `_MAKERS` when it is a new kind of work, one typed route body, one endpoint-matrix row and one row in the `ACTIONS` table of `tests/unit/test_studio_routes.py`. The start, the run loop and the refusals do not change.

1. In one short transaction the worker reads the operation with its campaign, set and item and refuses when: the business is read-only (`read_only`); the campaign is no longer editable, the set is not delivered or its inputs changed (`inputs_changed`); the item no longer shows the base version (`stale_version`); for a paid work, the hold was released (`attempts_exhausted`), both counted calls were used, or a daily cap is reached. A paid work then counts one call (`attempts`), before the call, so a crash mid-call errs toward fewer calls.
2. With no transaction open it makes the result. A new picture is always asked as a different take and must differ from every picture of the set, the item's own earlier versions included (perceptual hash, fewer than 10 of 64 bits is "the same"). An edited picture must differ visibly from its source (mean pixel difference of two small copies at least 2.0; `not_changed` otherwise) and must not drift into another item's picture. A rewritten text must not repeat a sibling. Crop and overlay are always drawn from the picture the model made, with the crop and overlays the item shows, so nothing is ever drawn twice. A restored picture is a copy of the stored file, checked against its recorded sha256 (`version_unavailable` when the file is gone or changed). A manual edit and a restored text are checked against the Feed rules again.
3. One transaction, **campaign locked first, then set, then item**, rechecks step 1 and then stores the asset, the version, its format check, shows the version, charges the hold in full, ends the operation and ends the job. Of two pictures finishing together that look alike, the second sees the first and is turned away.

A refusal, no image, an unusable image, a blocked format, a near-copy or an unchanged edit uses a counted call; after two the operation fails, the hold is released and the item is as it was (0 charged). A rate limit, timeout or storage outage gives the call back and retries the job. Failure codes on an operation: the model codes of P3.3 plus `not_changed`, `not_distinct`, `copy_invalid`, `format_blocked`, `overlay_too_long`, `urdu_not_supported`, `version_unavailable`, `inputs_changed`, `stale_version`, `read_only`, `ai_budget_reached`, `ai_paused`, `attempts_exhausted`. Progress events: `item_started`, `item_ready`, `item_failed`.

**A paid new picture is clean (owner's answer 8).** `regenerate` and `instruct` on a visual do not carry the overlay and crop of the version they replace. The item's `will_drop` (`overlay`, `crop`) says so before the click and the answer's `dropped` after it; both can be added again, free. `restore` brings a version back exactly, overlay and crop included.

**Derivatives.** A cropped or overlaid version stores the picture it was drawn from as `parent_version_id` and reads `derivative: true`. Every other version stores the version it replaced.

**History (FR-065, FR-094).** `GET …/history` returns every version of one item, newest first. `GET /v1/campaigns/{id}/content-history` returns every version the campaign ever held across all sets, stale ones included, newest first, by keyset on `(created_at, id)` (`limit` 1 to 200, default 50; `next_cursor` is null on the last page; a bad cursor answers 422 `invalid_cursor`). Each entry has the version with its format check and author, its item, slot and set, `shown`, `current` (false for a stale set; only a current set's versions can be restored), and the action and operation that made it (null for a version a set delivered). Both reads work in every campaign state.

**Scheduler.** `reconcile_holds` also ends an operation that is still `running` although its job failed for good (`attempts_exhausted`) and releases its hold in the same transaction. A job that is queued, running or retrying is never touched.

**Lock order, for every later slice:** campaign → set → item → selection → approval. Storing a version locks the item row inside the database (`guard_creative_version_insert`), so any code that writes a version must have locked the campaign first. The API does it in `open_set`, the worker in `load_item_job(lock=True)`.

**Known limits.** The three models (new picture, edit, rewrite) are proven with fixtures only. A model call made by an attempt that then failed is metered and paid by AdAura while the customer is charged 0 (at most two calls per action). A file uploaded by an attempt whose transaction never ran stays in storage with no row pointing at it. A version in a stale set cannot be restored; its text can be typed into `edit` on a current item.

## Reviews, selection and G2 (P3.4 push 2 · FR-048, FR-064, FR-069 to FR-077, FR-122 · D42, D44)

A campaign reaches `content_approved` when one visual and one text are **reviewed**, **selected by a person** and **approved by an Owner or Editor**. Every shown version gets a review with no user action. The review is advice: no code path reads a score to approve or publish anything (LI-5).

**Tables** (migration `20261208181619_content_review`, each with `business_id` and RLS):

| Table or column | Holds | Who writes |
| --- | --- | --- |
| `content_reviews` | One review of one exact version: `number` (1 to 5 per version), `status` (`pending`, `reviewed`, `review_failed`, `skipped`), `job_id`, `reused_from`, `score` (1 to 10, checked), `explanation` (≤ 280), `recommendation_kind` and `recommendation_text` (two plain columns, so a second recommendation cannot exist), `criteria`, `brand_findings`, `channel_findings`, `policy_flags`, `policy_checklist`, `plan_version_id`, `brand_version`, `model`, `prompt_version`, `failure_code`, `retry_at` | The worker queues and ends them. A member may insert a `pending` one ("review again"). Ending is once: `pending` → a final status |
| `recommendation_decisions` | `accepted` or `rejected` for one review, the `operation_id` an acceptance started, `voided_at` | The API inserts as an Owner or Editor. Only the database voids one, when its accepted action fails |
| `content_selections` | One row per campaign: the selected visual and text (item and version each), `destination_url` and `revision` | The API for a member. Two changes are made by database triggers only: "follow the item" and "clear the side" |
| `item_operations.review_id` | The review whose recommendation an action carries out | The API, on an acceptance |

At most one `pending` or `reviewed` review per version (partial unique index). Failed and skipped reviews stay as history.

**Routes.** Reads are open to every member in every campaign state. Writes need a writable business, an Owner or Editor and an idempotency key. Another business's IDs answer 404.

| Route | Body | Answer | Limit bucket |
| --- | --- | --- | --- |
| `GET /v1/campaigns/{id}/reviews` | | The latest review of every version the campaign shows now; exactly one entry has `prioritized: true`; `unreviewed` counts shown versions with no review yet | read |
| `POST /v1/campaigns/{id}/reviews` | `version_id` | 202 `review_id`, `job_id` ("review again") | free edit |
| `POST /v1/campaigns/{id}/reviews/{review}/recommendation` | `decision`, `rate_version?` | accept: 202 with the started action; reject: 200 | generation |
| `GET /v1/campaigns/{id}/selection` | | Both sides (item, version, review id, review status, score), `revision`, `fingerprint`, `blockers`, `ready_for_approval`, `approved`, `prioritized_review_id`, every G2 decision | read |
| `PUT /v1/campaigns/{id}/selection` | `visual_version_id?`, `copy_version_id?`, `destination_url?` (left out: the saved one stays; it may be sent alone; 422 `invalid_link` when it is not a public web page), `expected_revision` (0 before the first selection) | 200, the selection plus `approval_withdrawn` | free edit |
| `POST /v1/campaigns/{id}/decisions` (existed for G1) | `gate: "g2"`, `target_version` = the selection's `revision`, `fingerprint`, `decision`, `feedback?` | 202; `job_id` is null for G2 because nothing runs after it | decision |

Set detail (`GET …/generations/{set}`) now carries a compact `review {id, status, score}` and `selected` on each item. The full review is read from `GET reviews`; the selection's sides are compact for the same reason. A recommendation's price is not repeated on the review: its `operation` is quoted through the existing `GET /v1/billing/quote`.

**The reviewer's answer is read, never trusted** (`domain/creative/review.py`). The reviewer returns sub-scores with one suggestion each, a short explanation, brand judgements, a Feed suitability judgement and policy flags. Our code decides everything stored:

| Stored | How it is decided |
| --- | --- |
| `score` | Weighted sub-scores, rounded halves up (D44). Visual: garment fidelity 35, brand fit 25, plan fit 20, format fit 10, clarity 10. Text: brand fit 30, plan fit 30, clarity 25, format fit 15. Caps apply whatever the reviewer said: a language mismatch 4, an unverified number 6; a picture whose garment fidelity or plan fit is 5 or lower scores no higher than that sub-score; the differences from the real photos limit the sub-scores first (table below, `rubric.v3`); a format problem our own check found caps the format sub-score at 5 |
| Recommendation | The suggestion of the lowest sub-score; a tie follows the weight order, so garment fidelity wins on a visual. Always exactly one, even when every sub-score is 10 (FR-075). Kind: `regenerate` when a visual's lowest is garment fidelity, otherwise `instruct`; `rewrite` for a text |
| `brand_findings` | `language`, `tone` and, for a visual, `visual_style`: `match` or `mismatch` (FR-070) |
| `channel_findings` | `suitability` (the reviewer's judgement for Facebook Feed) and `compatibility` (our own format check: ratio, size, overlay area, text limits) (FR-071) |
| `policy_flags` | Up to 5, each with a rule of the fixed checklist `meta_policy.v1`, the element and the concern. Unknown rules are dropped. Our code adds flags for listed risky phrases. Always shown with "AdAura advice, not Meta's review decision"; a flag never blocks (FR-072) |
| `unverified_number` | Any number, percentage or price in a text that appears nowhere in the product description, key message, plan or overlays (LI-4). An English number word from one to ten in those sources counts as its digit, so "Three-piece" makes "3-piece" known |

An answer that cannot be read (bad JSON, a sub-score outside 1 to 10, a missing criterion, a link, hidden characters) gets one corrected call and is then stored as `review_failed` with `review_invalid`. The rubric (`rubric.v3`), the prompt (`review.v3`) and the checklist version are stored with every review.

**What a picture is compared with (D60).** The reviewer gets previews of three pictures, in this order: the ad picture, the approved fitting (only when a model wears the product) and the main product photo. A photo that was removed is left out, and what it would show is not compared. For each aspect the answer holds `seen`, `expected` and `level` (`none`, `small`, `clear`). They are stored in `criteria.comparison` and returned with the review.

| Aspects | Limits | One small | Several small | Clear |
| --- | --- | --- | --- | --- |
| `garment_colour`, `garment_pattern`, `garment_shape`, `garment_pieces` (need the product photo); `face`, `skin_tone`, `body` (need the fitting) | Garment fidelity | 8 | 7 | 4, so the score is at most 4 |
| `setting` | Plan fit | 8 | 7 | 4, so the score is at most 4 |
| `writing`, `realism` | Clarity | 8 | 7 | 4, and the score is at most 6 |

**To add an aspect:** a value in `Aspect`, its line in `LIMITS` and `_ADVICE` (`domain/creative/review.py`), and what to look at in `_LOOK_AT` (`adapters/ai/reviewer.py`). Raise both versions, then run the test set.

**How a review is queued.** One path (`queue_review` under the campaign lock), used by four callers:

1. The worker that closes a set with at least one visual and one text queues one review per shown version, in the closing transaction.
2. The worker that finishes an item action queues the review of the new version.
3. `PUT selection` queues the review of a selected version that has none (a visual of a visuals-only set can be selected with a text of another set).
4. The scheduler tick `reconcile_reviews` (every 60 s, 50 per pass) queues what is missing and what is due again. It looks only at campaigns at `content_review` of businesses that are not removed.

A crop, an overlay or a restored version costs no model call: the judgement of its parent version is read back, our own checks are computed again for the new version, and the review stores `reused_from`. A review whose version is no longer shown when its turn comes is `skipped` without a call. So is a review of a business that was removed after the review was queued (`ReviewJob.outdated`): nobody can approve its content, and the sweep leaves such a business out for the same reason.

**Failed reviews and when they are tried again** (`domain/creative/review_queue.py`; owner's condition B). The job retries a rate limit or an outage itself (3 attempts). When that is used up the review is stored `review_failed` with a `failure_code` and, when waiting can help, a `retry_at`:

| `failure_code` | `retry_at` |
| --- | --- |
| `rate_limited` | 15 minutes; after one earlier retried failure 1 hour; after two the provider's reset |
| `provider_unavailable`, `timed_out` | 15 minutes; then 1 hour |
| `quota_exhausted` (a 429 naming a per-day quota) | The next 08:05 UTC, just after the provider's midnight-Pacific reset in summer and winter. No job retry. The worker process makes no further review call until then; reviews that start meanwhile fail at once with the same time |
| `ai_budget_reached` (our own daily cap) | The next 00:00 UTC |
| `review_invalid`, `ai_paused`, `generation_unavailable`, `read_only`, `attempts_exhausted` | None. Only a member asks again |

The scheduler queues a new review only when `retry_at` has passed, the version is still shown and it has fewer than 5 reviews. "Review again" answers 409 `review_in_progress`, `already_reviewed` or `too_many_reviews`. A review whose job died for good is ended by the same tick (`stuck_reviews`). When the last waiting review of a set ends, the member who asked for the set gets one notice (`content_reviewed`: how many were reviewed, how many were not); the set row is locked first, so two reviews ending together write one.

**Selection.** A member selects one visual and one text, each the version its item shows now, from a set of this campaign that is `complete` or `partial`. The two may come from different current sets. One side alone is stored. A shown version can be selected before it is reviewed; the review is required at G2. Selecting the same pair again changes nothing and returns the same `revision`.

**G2 is a database gate (D42).** No workflow thread waits and no job starts. The approval row and the stage change to `content_approved` are one transaction. `guard_approval` checks, for gate `g2`: an acting Owner or Editor (`AD005`, `AD007`), a standing G1 on the latest plan, stage `content_review`, the selection's ID and revision, the fingerprint, both versions still shown, both reviews `reviewed`, and no running operation on either item (`AD006`). A worker has no insert grant on approvals. A rejection stores the feedback and leaves the stage.

`blockers`, in this fixed order: `plan_not_approved`, `generation_in_progress`, then for the visual and for the text `no_visual` / `no_copy`, `…_in_progress`, `…_review_missing`, `…_review_pending` or `…_review_failed`. A decision is refused for the most lasting reason first (`decision_refusal`), so a member is told to reload only when a reload would help: `already_approved`, `plan_not_approved`, `generation_in_progress`, `not_in_review`, `selection_invalid` (with `reasons`), then `stale_approval` (with `current_revision` and `current_fingerprint`).

**The fingerprint (`g2.v1`, and `g2.v2` with a website link).** sha256 over the recipe name, the campaign, the visual version, the text version, the review of each, the approved plan version and, in `g2.v2`, the website link, in that order; null while any but the link is missing. The recipe exists twice: `adaura.selection_fingerprint(business, campaign)` in SQL (the guard uses it) and `selection_fingerprint(...)` in `domain/creative/selection.py` (what a member is shown). **Change both together and rename the recipe.** `Desk.sound` in `tests/integration/review_desk.py` compares them after every step of the cloud tests.

**What withdraws G2.** Only the database does it (`withdraw_content_approval`), so no route or worker can forget. It marks the standing approval superseded, moves `content_approved` back to `content_review` and writes the audit row `content.approval_withdrawn` with `details.reason`.

| Change | Trigger | Reason | Effect |
| --- | --- | --- | --- |
| A selected item shows a new version | `creative_items_selection_follows` | `item_changed` | The selection follows the item, `revision` + 1, G2 withdrawn |
| A different version or website link is selected | `content_selections_withdraw` | `selection_changed` | G2 withdrawn |
| A set with a selected item becomes `stale` | `generation_sets_selection_leaves` | `set_stale` | That side is cleared, `revision` + 1, G2 withdrawn |
| An input changes while a selected item's set is running again ("retry missing") | `invalidate_content` clears the side in the member's transaction | `set_stale` | G2 withdrawn at once; the worker later closes that set as stale |
| A new plan version | `supersede_on_new_plan` | `new_plan` | G1 and G2 withdrawn |
| A failed action on a selected item, a change to an unselected item, a new set, "retry missing" alone, a brand profile edit | | | Nothing: G2 stands. While a set runs again the stage is `generating`; when it closes the stage returns to `content_approved` |

A write that withdrew G2 says so: the answer of `PUT selection` and the progress event of the job carry `approval_withdrawn`. The campaign row's `revision` rises with the stage, so an open campaign edit form becomes stale (409 on save) and must reload.

**The two invariants.** Every test of this slice asserts both after every step:

1. A standing G2 always names what is selected now: its fingerprint equals `selection_fingerprint` of its campaign.
2. A campaign at stage `content_approved` always has a standing G2 (`campaigns_guard_content_approved` refuses the stage without one; `approvals_reopen_content` moves it back when the approval is superseded).

**What P4 reads.** `approved_content(conn, business, campaign)` in `adapters/selections.py` returns the standing G2 with the exact visual version, text version and plan version, or raises `ContentNotApproved`. It also requires stage `content_approved`. The package builder must use it and nothing else (FR-077, FR-121).

**Refusals.**

| Code | Status | When |
| --- | --- | --- |
| `selection_invalid` | 409 | A choice that cannot be selected (`reasons`: `wrong_kind`, `item_not_ready`, `not_shown`, `set_not_current`) or a decision that is still blocked (`reasons`: the blockers) |
| `stale_revision` | 409 | `expected_revision` is not the selection's; carries `current_revision` |
| `stale_approval` | 409 | The decision's revision or fingerprint is not what stands now; carries both current values |
| `already_approved`, `not_in_review`, `plan_not_approved`, `generation_in_progress`, `content_locked` | 409 | As named |
| `stale_version` | 409 | A recommendation of a version its item no longer shows. The one code for "not the version shown", as for item actions |
| `already_decided` | 409 | A second decision on a recommendation. The same idempotency key replays the first answer |
| `review_in_progress`, `already_reviewed`, `too_many_reviews` | 409 | "Review again" |
| `forbidden` / `not_found` | 403 / 404 | Role; another business or campaign |

An acceptance that cannot be paid (402) or whose rate changed (409 `quote_changed`) stores no decision. An accepted action that fails charges nothing and voids the decision (`item_operations_void_acceptance`), so the member can decide again.

**Lock order, for every later slice:** campaign → set → item → selection → approval. Every transaction that can change a shown version, the selection or an approval locks the campaign row first. The triggers above touch the selection and the approval from inside an item or set update, which is safe only because the campaign is already locked.

**Database roles.** The selection guard runs with the owner's rights, where `current_user` is the owner and not the calling role, so it does not tell the roles apart by `current_user` for the two trigger-made changes: it allows exactly "follow the item" and "clear the side" from a trigger and nothing else. The worker cannot write a selection or an approval; the API cannot end a review or write a version.

**Known limits.** The reviewer is proven with a fixture only: our reading, scoring and limits are proven, a real model's judgement is not (FR-070 especially). The weights, caps and the checklist `meta_policy.v1` are working values until model selection and the P4 check against Meta's current policy. Reviews are free for the customer and count against the same daily AI caps as paid work. The sweep does not retry a failed review of a campaign that is at `content_approved`; it does once the approval is withdrawn. `invalidate_content` clears a selection only while the campaign is editable; what a locked campaign's selection does when an input changes is a P4 decision. The planner still has its own provider error classification.

## Text models (D58)

`api/adaura/adapters/ai/text.py` is the one connection between the text jobs and a provider.

```
ModelPlanner   ModelCopyWriter   ModelReviewer      prompt, schema and checks
          \           |            /
            ask_json(TextModel, TextRequest)        answer read as JSON, failures in the job's words
                      |
                  GeminiText                        one request to one provider
```

| Type | Content |
| --- | --- |
| `TextRequest` | `system` (our fixed instructions), `prompt`, `schema` (JSON Schema of the answer), `temperature` and `pictures`, sent after the prompt in order |
| `TextAnswer` | `text`, as the model wrote it, and the tokens the provider counted. Empty text means no answer |
| `TextModel` | `provider`, `model`, `complete(request)`: one call, no retry, no second model, and `check()`: whether the provider knows the model, at no cost |

A job sees one of these codes only after its backup models failed too ([below](#backup-models-d58)).

| Code (`provider_errors.py`) | Meaning | Failure class | What the workers do |
| --- | --- | --- | --- |
| `model_rate_limited` | 429, too many requests now | `rate_limited` | Retry with backoff |
| `model_quota_exhausted` | 429 that names a per-day limit | `rate_limited` | Do not ask again today: a plan, a fashion model, a fitting or an edit fails and releases its credits, an ad picture or text of a set ends as failed and is not charged, a review waits for the reset |
| `model_unavailable` | No answer in 60 seconds, a dropped connection, 408 or 5xx | `transient` | Retry with backoff |
| `model_gone` | 404 | `invalid_input` | End |
| `model_refused` | Any other 4xx, or an empty answer | `invalid_input` | End, or one more try where the job allows it |
| `model_output_invalid` | The answer is not JSON, or not the shape the job needs | `invalid_input` | End, or one more try where the job allows it |

A failed call keeps the tokens the provider counted, so it is metered too. All text that AdAura did not write goes through `prompting.data_section`, which a closing tag inside the text cannot end.

**To add a text provider:** write its class in one new file with `provider`, `model`, `complete` and `check`, translate its failures with `provider_errors.classify`, and add it to `make_text_model`. Check that its models read pictures if it will review. No job changes. **To add a text job:** write its prompt, schema, messages and checks, and call `ask_json`. Add its module to the import rule in `pyproject.toml`.

## Model list and settings (D58)

`api/adaura/domain/ai_models.py` is the only place that knows a model or a provider. Each entry has the provider, the name, what it makes (`text` or `picture`), the most input pictures it takes, and its price. `ai_prices.py` prices usage from it.

| Setting (`ADAURA_...`) | Job | The model must |
| --- | --- | --- |
| `AI_PLAN`, `AI_COPY` | Plan, ad text | Make text |
| `AI_REVIEW` | Scoring | Make text and take 1 picture |
| `AI_FASHION_MODEL` | A fashion model from words | Make pictures |
| `AI_FITTING` | A fitting | Make pictures and take 2 |
| `AI_VISUAL`, `AI_EDIT` | An ad picture, a change to one | Make pictures and take 1 |
| `AI_PROVIDER` | Every job without its own setting | `off` (default) or `fixture` |

A value is `off`, `fixture`, or one or more `provider:model` names separated by commas: the model and then its backups. The API and the workers read the same settings: the API to refuse a paid request before it holds credits, the workers to call the model. **Give both the same values.** Jobs that name the same model share one connection.

AdAura stops at start, and names the setting, when:

- a model or a backup is not in the list, cannot do the job or is named twice, or `off` or `fixture` stands beside a model (both apps);
- the provider's key is missing, or AdAura has no connection to that provider (workers);
- the environment is `production` and the choice is `fixture`, a provider marked `development_only`, or a provider whose paid service the owner has not confirmed (`ADAURA_GEMINI_BILLING_CONFIRMED`) (both apps). The `mvp` environment has no such guard.

A refused value is never repeated in the message, because it may be a key pasted into the wrong line.

**To add a model:** one entry, with its price read from the provider's page, and today's date in `PRICES_READ_ON`. **To retire one:** delete the entry; stored results and usage rows keep its name. **To add or remove a provider:** its line in `PROVIDERS` (keys, development only or not, when it gives its daily amount back, and whether all its models share that amount), its models, and its connection in `make_text_model` or `make_image_model`. **To add a job:** a value in `AiJob`, its line in `NEEDS` and a field in `Settings`; a test fails if the field is missing.

An ad picture is made from up to 5 product photos, or from the fitting and those 5, so up to 6 pictures, main one first. Cloudflare Klein takes 4, so its connection sends the first 4.

### Cloudflare pictures, development only (D58)

`api/adaura/adapters/ai/cloudflare/` is the free picture service used until Gemini billing is on. The folder holds the connection, its two settings and its tests. Only two other files name it: `domain/ai_models.py` (the provider and its models) and `adapters/ai/image.py` (one branch in `make_image_model`).

| Setting, read by the workers only | Value |
| --- | --- |
| `ADAURA_CLOUDFLARE_ACCOUNT_ID` | 32 characters, from the dashboard's Workers AI page |
| `ADAURA_CLOUDFLARE_API_TOKEN` | A token with Workers AI permission and nothing else |

A missing or malformed value stops the workers at start, by name, when a `cloudflare:` model is chosen. A wrong token is found by the check at start (`ai_model_unusable`).

| Model | What is sent | Time limit |
| --- | --- | --- |
| `flux-2-klein-4b` | A form: `prompt`, `width`, `height` (about 1 megapixel in the asked shape), `seed`, and the first 4 pictures as JPEG, at most 1,024 pixels on the long side | 60 s |
| `flux-1-schnell` | JSON: `prompt` and `steps` (4), nothing else. Always 1024 x 1024 | 30 s |

Cloudflare's own error number decides, because one HTTP status can mean two things ([its list](https://developers.cloudflare.com/workers-ai/platform/errors/)): 3036 and 4006 are `model_quota_exhausted` (4006 is what a used-up free day really answered on 28 December 2026, with HTTP 429; the list does not name it); 3040 is `model_rate_limited`; 3042, 5007, 5028 and 7000 are `model_gone`. Any other number is judged by its HTTP status, like every provider. Only the number is logged, never the message.

**To remove it:** follow the four steps at the top of the folder's `__init__.py`. `test_removable.py` keeps that possible: it fails if any other module, test or migration names Cloudflare, or if the API or the workers cannot load without the folder. Tests outside the folder that need a free provider use the made-up one, `trial`, in `tests/unit/conftest.py`.

**A package may hold its own tests** in a folder named `tests`. pytest, Ruff, the coverage count and the import rules know that name, and the Docker image leaves it out. Only tests in such a folder may import the workers from an adapter.

### Backup models (D58)

`api/adaura/workers/backups.py` holds the whole rule. A `Lineup` is the model of a job and its backups. Every worker makes its call through `ask`, which passes the worker's own call to the next model only when the one before could not answer.

| What the model did | What happens |
| --- | --- |
| `model_rate_limited`, `model_unavailable` | The backup is asked now. The next call starts with the first model again |
| `model_quota_exhausted` | The backup is asked now, and the first one is left alone until its daily reset. Cloudflare counts one amount for the account, so there its other models are left alone too |
| `model_gone` | The backup is asked now, and the model is looked for again after an hour |
| `model_refused`, `model_output_invalid`, anything else | No backup. The job decides, as before |

- **Counting.** Each call has its own `ai_usage` row with the model that was asked, and the daily caps are read before every backup call. A stored result names the model that made it, also when the attempt that made it crashed (`model_that_answered` reads it from the usage rows).
- **Nobody answers.** The job gets the failure with the shortest wait: busy or no answer first, then the daily amount, then gone. From there on nothing differs from having one model.
- **Reviews keep to one model per campaign.** `scoring_model` reads which model finished the campaign's last review that needed a call. That model is asked alone. Reviews run side by side, so it is read again under the campaign's lock before a score is stored; a score of another model is dropped (`scorer_changed`) and the job runs again with the right one. The dropped call is counted and paid. If the job has no attempt left, the review fails as `provider_unavailable` and the scheduler queues it 15 minutes later. When the model is gone or no longer in the setting, the review goes to the first model that is there.
- **What is remembered** (`Availability`) lives in one worker process and is shared by all its jobs. Losing it costs one refused call.
- **Time.** An attempt of a review or an item action may take 75 seconds for each call and model, plus 30: 180 seconds with one model, 330 with a backup.
- **In the logs:** `ai_backup_used`, `ai_daily_amount_used_up`, `ai_model_gone`, and at start `ai_model_unusable` or `ai_model_check_failed`. An unusable backup is an error to act on: nothing else shows it before the day it is needed.

**To give a job a backup:** add the model to its setting and restart the API and the workers. **To add a job or a worker that calls a model:** take a `Lineup` and call `ask`, or use `Calls`; a direct call to a model has no backup and is not capped.

**Customers never see the model (D59).** The API has no field for the model, the provider or the prompt version of a result; the database keeps them. Do not add one, and do not put a provider's name in a message. `test_api_contract.py` checks the published contract, but not the free-form fields (`input_refs`, a review's `criteria` and findings), so keep them clean by hand.

## Email service (D53)

`api/adaura/adapters/email/` hands one email to an email service. [Occasion emails](#occasion-emails-d56) are the only ones AdAura sends.

| Type | Content |
| --- | --- |
| `EmailMessage` | `to` (one plain address), `subject` (one line), `text`, optional `html`, `kind` (1 to 64 letters, digits, `_`, `-`; becomes the service's tag) and `key` (1 to 256 visible ASCII characters, for example `occasions/<delivery id>/<address hash>`). Optional: `reference`, our own ID, which comes back in delivery reports, and `unsubscribe_url`, which becomes the mail program's unsubscribe button. Address, subject and content are left out when it is printed |
| `EmailReceipt` | `provider` and `message_id`. The service **accepted** the email; bounces are reported later. Store both, so a delivery report can be matched |
| `EmailError` | `code`, its `FailureClass`, an optional `retry_after`, and `detail`, the service's own short error name |

| Code | Meaning (Resend's answer) | Failure class |
| --- | --- | --- |
| `email_unavailable` | Timeout, 5xx, an unreadable answer or `concurrent_idempotent_requests`. Send the same message again | `transient` |
| `email_rate_limited` | `rate_limit_exceeded`, 10 requests a second per Resend team. Wait `retry_after` | `rate_limited` |
| `email_quota_exhausted` | `daily_quota_exceeded` or `monthly_quota_exceeded`. Waits for the next UTC day; a used-up month is tried again daily | `rate_limited` |
| `email_misconfigured` | 401, 403, or 400 "API key is invalid"; also a sender domain that is not verified. An operator must act | `invalid_input` |
| `email_key_reused` | `invalid_idempotent_request`: the key was used for different content, or the From address changed between tries | `invalid_input` |
| `email_refused` | Any other 4xx, or a message our own checks refuse | `invalid_input` |
| `email_off` | Email is off, or its key or sender address is missing | `invalid_input` |
| `email_outcome_unknown` | Never from Resend. For a service that cannot recognise a repeated key, after a lost answer: look it up, do not send again | `ambiguous_external` |

**To add a service:**

1. Write its sender in one new file, `adapters/email/<service>.py`, with `provider`, `send` and `aclose`. Translate its answers into the codes above. Read its documentation for repeated sends first: without idempotency keys, a lost answer is `email_outcome_unknown`.
2. Add a line to `make_email_sender` in `adapters/email/__init__.py`.
3. Add its name to `EmailProvider` and its key to `WorkerSettings` in `settings.py`, with the start-up check, and to `.env.example`.
4. Add it to `SERVICES` in `tests/unit/test_email_adapters.py` with a fake server. The shared tests must pass without being changed. If its keys have a new shape, add that shape to `PATTERNS` in `adapters/logging.py`.

Code that sends email does not change. When switching a live service, let started retries finish first: a key known to the old service means nothing to the new one.

### Occasion emails (D56)

Rules are pure code in `domain/planning/occasion_emails.py`; the look is one function, `adapters/email/layout.py`, which writes the HTML and the plain text from the same `EmailContent`. A later kind of email needs its own content function and a value in the `kind` checks, not another template.

| Step | Where | What must stay true |
| --- | --- | --- |
| Write | `workers/occasion_emails.py`, hourly on the scheduler, only when an email provider and `ADAURA_WEB_URL` are set | The occasions (`occasion_alerts`, kind `email`) and one `email_deliveries` row per person are saved in one transaction. Nothing is saved when nobody can get it |
| Hand out | `queue_due`, every minute, through the outbox to the batch pool | One message per attempt; a lost message is queued again after ten minutes |
| Send | `workers/email.py`, task `email.send` | The row is claimed with a two-minute lease. Role, choice, blocked address and read-only mode are checked again. Same content and key on every try, at most 8 a second in the one batch worker, and none after 23 hours, because Resend forgets a key after 24 |
| Report | `POST /v1/webhooks/resend` → `record_email_report` | The row is found by our own ID, sent as the tag `reference`. A report only moves a row forward, so repeats and wrong order are harmless |

`email_deliveries.status`: `queued` → `sending` → `sent` → `delivered`, `bounced` or `complained`; or `skipped` (may not get it any more) or `failed`. The written email is removed when the row leaves `queued` and `sending`. No row holds an address; the unsubscribe token and blocked addresses are stored as SHA-256.

| Route | Who | Result |
| --- | --- | --- |
| `GET /v1/email-preferences` | Any member | `occasions`, `can_receive` (Owner or Editor), `sending` (a provider is on), `address_blocked` |
| `PUT /v1/email-preferences` | Any member, also in read-only mode | Saves the member's own choice for the open business |
| `POST /v1/email/unsubscribe` | Anyone with the token of one email | Turns that kind off for that person and business. 404 for an unknown token; repeating it is harmless |
| `POST /v1/webhooks/resend` | Resend, signed by Svix | 400 for a bad signature or a malformed event, 503 until `ADAURA_RESEND_WEBHOOK_SECRET` is set. The payload is not stored |

The web app has `/unsubscribe` (asks, then stops), `POST /api/email/unsubscribe` (the one-click address in `List-Unsubscribe`, RFC 8058) and `/open?business=&to=`, which only leads to `/occasions` and `/notifications`.

## Lifecycle and external effects

| From | Event | To |
| --- | --- | --- |
| Draft | Prepared work is available for formal content review | Review |
| Review | Brief or source input changes materially, or content requires revisions | Draft for replanning or Review for content-only revision |
| Review | Valid G3 and committed publish intent | Submitting |
| Submitting | Meta creation completes with recorded resource IDs | Submitted |
| Submitting | A create step fails with available evidence | Failed. Retain IDs and show retry/reconciliation state. |
| Failed | Confirmed recoverable operation resumes missing steps | Submitting for same approved package, or Review for changed package |
| Submitted | Provider reports review in progress | Platform Review |
| Submitted / Platform Review | Provider reports rejection | Rejected. Show reason and ID. Revision returns to Review. |
| Submitted / Platform Review | Approved and verified with future start or current delivery | Scheduled or Active respectively |
| Scheduled / Active | Confirmed pause or scheduled start reached and delivery confirmed | Paused or Active as applicable |
| Paused | Authorized resume confirmed; future or current window remains valid | Scheduled or Active |
| Scheduled / Active / Paused | Delivery window ends and completion is reconciled | Completed |

Persist configured, effective and last-observed Meta state separately from AdAura status. Ignore stale observations using provider observation time and resource/version checks. Jobs can fail or pause at any stage without automatically labeling the entire campaign Failed. For a live campaign, prepare changes as a new working revision beside the active version. Keep serving status and revision approval status distinct. Direct changes to live spend, target or content need an authorized versioned operation. [Meta ad state reference](https://developers.facebook.com/docs/marketing-api/reference/ad-group/)

## Credit and reporting invariants

- Lock the business entitlement and applicable credit buckets when reserving. Hold monthly capacity first, then top-ups. Record allocations per bucket and versioned rate, using one logical operation key. Commit a debit once its promised output is durably usable. On terminal failure release the unused hold to its original bucket. Preserve expiry of its originating monthly grant. For partially successful independent work, charge only independently deliverable quoted units and release the remainder. A retry of an existing branch uses the existing reservation.
- Paid monthly grant replaces the expiring period's allocation. Non-expiring top-ups carry across cycles. A replayed webhook or duplicate transaction webhook type cannot grant twice. On confirmed renewal failure, block ordinary merchant mutations, including draft/brand edits, invitations, approvals, paid jobs and delivery changes. Permit session controls, the Owner's billing recovery, payment webhook repair and read-only provider reconciliation. Hold any pending activation while billing or membership prevents authorization. Preserve previously active delivery. Reopen writes only after a verified recovery, then revalidate pending work.
- For FR-139, generate a subscription-scoped sandbox portal session and test payment details, invoices, plan switching and cancellation. Hosted upgrades/downgrades depend on Paddle's availability of product collections for the account. Record the missing capability if unavailable. An application-led Paddle API plan change would need its own product acceptance and evidence. [Paddle hosted plan changes](https://developer.paddle.com/build/subscriptions/customer-portal-upgrades-downgrades/)
- Seal the target Facebook Page and the Facebook Feed placement in the package. Apply the approved daily or lifetime budget to one ad set. Reconcile all mapped resources before retries or changes.
- Calculate CTR = 100 × clicks / impressions, CPC = spend / clicks, CPM = 1,000 × spend / impressions. Keep absent numerators and zero denominators unavailable. Query campaign totals independently from placement breakdowns. Unique reach across placements or dates cannot be added safely. Apply [D7 analysis defaults](ALIGNMENT.md) and the [PRD scenario formula](PRD.md) to the appropriate data only.
- Initial operating fixture for G5 uses a 24-hour proposal expiry and a 10% maximum per-target relative change. Reject proposals based on zero starting budgets, insufficient evidence, changed originals or a different policy version. G5 readback covers both sides of a redistribution, including partial writes and retries. These two numbers are proposed test parameters.
