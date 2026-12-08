# Backend roadmap: complete AdAura backend (P1b → P7), tested, secured and reliable

**Status:** P1b and P2 are done. P3 is planned in detail in [2026-12-06-p3-creative.md](2026-12-06-p3-creative.md); where this roadmap's P3 summary differs, that plan wins. Delivery changed from one PR per milestone to direct pushes to `main`.

## Context

**Done and verified on Supabase Cloud + Upstash:**
- P0 foundation.
- P1a identity (FR-001–005).
- P2a onboarding (FR-016–023): brand profile, competitor references, minimal jobs, outbox relay, brand-context reader.

**Remaining:** FR-006–015 and FR-024–140. That covers platform core, campaigns and planning, creative, Meta publishing, performance, billing, and integrated evidence.

**Goals:** a complete backend with every test passing, provable security and higher reliability and maintainability. The frontend is out of scope until the owner says otherwise.

**Owner decisions (2026-12-05):**
- **Providers:** no provider accounts exist yet. Every Gemini, Meta and Paddle adapter sits behind a Protocol with deterministic recorded fixtures or fakes. Live verification is a separate, labeled step per adapter once credentials exist. Gemini goes through an API key first, with Vertex later behind the same interface.
- **Deployment:** local first, using compose with Supabase Cloud and Upstash. Google Cloud artifacts are written but not provisioned.
- **Pricing:** a labeled sandbox test catalog and operation rates, versioned and replaceable without code.
- **Delivery:** one PR per milestone, P1b → P2 → P3 → P4 → P5 → P6 → P7. Each PR carries its migrations, tests, docs and evidence.
- **Security CI on every PR:**
  - pip-audit, pnpm audit and Dependabot.
  - Ruff `S` rules, Semgrep and CodeQL.
  - gitleaks in CI and as a pre-commit hook.
  - OWASP ZAP API scan.
  - A threat model, plus an endpoint-by-role-by-tenant matrix test.
- **Observability:** OpenTelemetry traces and metrics, plus JSON logs with redaction. Console export now, Google Cloud later. No Sentry.
- **Meta tokens:** envelope AES-256-GCM with a versioned master key from the environment. Rotation is supported.
- **Rate limits:** Redis sliding window per user+business. The values are recorded as D8 defaults.
- **Coverage gate:** 90% branch coverage on `adaura/domain`, 80% overall. Hypothesis property tests cover the credit ledger and the state machines.
- **Load:** Locust in P7.

## Existing code to reuse (do not reinvent)
- **Tenancy and errors:**
  - `adapters/tenancy.py`: `tenant_transaction`, `business_transaction`, `resolve_member`.
  - `api/dependencies/auth.py`: `current_member`, `CurrentMember`.
  - `api/errors.py`: `ApiError`, `install_error_handlers`.
- **Jobs and queues:**
  - `adapters/jobs.py`: `enqueue_job`, `start_job`, `finish_job`, `record_progress`, `PostgresJobStore`.
  - `workers/relay.py`: `relay_once`, `PostgresOutbox`, the `ROUTES` allowlist.
  - `workers/brokers.py`: `make_broker`. `workers/run.py`: `serve`.
  - `domain/campaigns/jobs.py`: `operation_key`, `JobStatus`.
- **Brand and web:**
  - `adapters/brand_context.py`: `PostgresBrandContextReader.load(business_id, version)`, the FR-018 input to every agent.
  - `adapters/public_web.py`: the SSRF-safe fetcher pattern. `adapters/clerk_directory.py`, for invitations and removal.
- **Tables already migrated but unused:**
  - `idempotency_keys`, `workflow_runs`, `progress_streams`/`progress_events` (sequence trigger), `notifications`, `invitations`, `inbox_events.processed_at`.
  - All billing tables: `plan_catalog` (sandbox check), `operation_rates`, `subscriptions`, `billing_periods`, `credit_reservations`, `credit_ledger` (unique per source), `quota_usage` (lock row), and the `credit_balances` view.
- **Test patterns:**
  - Fake stores on `app.state` with `dependency_overrides`.
  - `tests/fixtures/tenants.py`: 2 businesses × roles.
  - Cloud tests gated on `ADAURA_RUN_CLOUD_TESTS=1`.
  - Worker subprocesses with a per-test `ADAURA_QUEUE_PREFIX`.
- **Migration routine:** apply through the Supabase connector, rename the file to the cloud version, pin it in `tests/unit/test_migrations.py`, end every migration with `revoke execute … from public` plus explicit grants, then run the security advisor.

## Defects to fix first (start of P1b)
1. **`start_job` re-claims a live `running` job.** (`adapters/jobs.py:59`) A redelivered message runs twice. Fix: claim `running` only when the lease has expired, add `lease_token`, and have `finish_job` compare the token.
2. **Long jobs get reclaimed mid-run, and replicas share one consumer.** (**Correction, 7 December 2026.** The second half was a misreading of taskiq-redis. Its `consumer_id` is the stream position a new consumer group starts from (`"0"` means from the first message), not a consumer name. Each process already read under its own random name, so replicas never shared one. `consumer_id` stays `"0"`. P3.1 only makes the name explicit and readable (`consumer_name`: host, process ID and a random part) and adds a test that the start position is a valid stream ID.) (`brokers.py`) It uses `unacknowledged_lock_timeout=30` and `consumer_id="0"` for every pool. Fix: per-pool timeouts (interactive and publish 600 s, batch 300 s), `consumer_id` from hostname+pid, and a lease heartbeat.
3. **The relay retries poison rows forever.** Fix: increment `outbox.attempts`, set `last_error`, and dead-letter after `max_attempts`.
4. **`enqueue_job` hard-codes `max_attempts = 1`.** Fix: take it from a per-task `RetryPolicy`.
5. **`main.py` builds settings at import and logs with ad-hoc JSON.** Fix: a `create_app()` factory, which ZAP and the matrix tests also need, plus structured logging.

## Milestones (one PR each)

### P1b · Platform core: FR-004/005 remainder, FR-119–126, foundations of FR-128–138
**Migrations:**
- `platform_runtime`:
  - `jobs.lease_token`, `next_attempt_at`, `last_error_code`; `outbox.max_attempts`.
  - New tables `dead_letters` and `scheduler_leases`.
  - Worker-only definer functions `acquire_lease`, `expired_job_leases` (returns IDs only) and `purge_idempotency_keys`.
  - `idempotency_keys`: in-progress marker plus `completed_at`.
- `credits_and_quota`, definer functions that lock `quota_usage`:
  - `reserve_credits(op_key, operation, job_id, actor)`: monthly credits first, idempotent per key, SQLSTATE `AD001` when credit is short.
  - `settle_credits(reservation, delivered_units)`: partial delivery charges only what was delivered.
  - `release_credits`, `allocate_slot(kind)`, `release_slot`.
  - `entitlement_overrides`: the test entitlement. Only the ops role can write it.
  - `current_entitlement()`: slots, accounts and `write_mode` (`full` or `read_only`).
- `seed_sandbox_catalog`: `SANDBOX TEST` plans with `pri_sandbox_*` placeholder price IDs, and v1 rates for `plan.generate`, `model.generate`, `fitting.generate`, `creative.set`, `creative.item_regenerate` and `replacement.generate`.

**Code:**
- **Domain:**
  - `domain/campaigns/jobs.py`: `RetryPolicy`, `FailureClass` (transient, rate_limited, invalid_input, stale_approval, ambiguous_external), backoff with full jitter.
  - `domain/campaigns/{progress,notifications}.py`.
  - `domain/identity/{invitations,membership_removal}.py`.
  - `domain/billing/{credits,entitlements,quota}.py`: pure, property-tested.
- **Adapters:** `idempotency.py`, `events.py` (replay plus a Redis wakeup on `adaura:events:{business}`), `notifications.py`, `credits.py`, `entitlements.py`, `rate_limit.py`, `telemetry.py`, `logging.py`.
  - The rate limiter is a Lua sliding window on a separate `ADAURA_CACHE_REDIS_URL`; the queue Redis stays noeviction.
  - Logging uses a redacting JSON formatter.
- **Workers:**
  - `workers/runtime.py`: the `@durable_task(kind, policy)` wrapper. It claims, heartbeats, classifies errors, schedules retries through an outbox row with `available_at`, writes the DLQ and a notification on exhaustion, publishes the SSE wakeup after commit, and propagates `traceparent`.
  - `workers/scheduler.py`: one process holding a lease. It hosts `relay_once` (D12). Idempotent ticks are keyed `schedule:{name}:{window}`: `reconcile_leases` each minute, `reconcile_reservations` every 5 minutes, `purge_idempotency` hourly.
- **API dependencies:** `idempotent(command)` (replay, 409 `idempotency_conflict`/`idempotency_in_progress`), `rate_limited(bucket)`, `writable_member` (403 `read_only`).

**Endpoints:**
- `GET /v1/workspace`.
- `POST/GET/DELETE /v1/invitations`: Owner, through Clerk.
- `DELETE /v1/members/{id}`: Owner, 409 `last_owner`.
- `GET /v1/events`: SSE.
  - Replays from `Last-Event-ID` for this business only, with a `reset` event past the end.
  - Polls every 2 s in case a wakeup is lost; 15 s heartbeat.
  - Rechecks membership every 60 s and closes at token expiry or 15 minutes. At most 5 streams per user.
- `GET/PATCH /v1/notifications`, `GET /v1/billing/usage`.

**Rate defaults (per user+business per minute):** reads 300, writes 60, generation 10, decisions 20, SSE connects 10. Webhooks: 600 per provider.

**Security CI (lands here):**
- `.github/workflows/security.yml`:
  - pip-audit on `uv export`, `pnpm audit --audit-level=high`.
  - Ruff with `S` added (S101 allowed in tests).
  - Semgrep with `p/python`, `p/owasp-top-ten` and custom `.semgrep/adaura.yml`: no f-string SQL, `set_config(...,true)` only, no httpx outside adapters, no logging of settings.
  - gitleaks.
  - ZAP API scan against `client/openapi.json`, served by a CI-only `tests/zap_app.py` with fake stores and a test signer.
- `.github/workflows/codeql.yml`, `.github/dependabot.yml` (uv, npm, docker, actions), `.pre-commit-config.yaml` (gitleaks, ruff, mypy).
- `pytest-cov` gate. `import-linter` keeps `domain` free of adapter imports.
- `docs/agent/THREAT-MODEL.md`: STRIDE per trust boundary, updated in every milestone.
- `tests/security/test_endpoint_matrix.py`:
  - `ENDPOINT_POLICY[operation_id]` lists the allowed roles, write mode and tenant-ID parameters. A route with no policy fails the test.
  - Each route is exercised as owner, editor, viewer, a removed member, with another business's IDs, and in read-only mode. The test has a unit variant and a cloud variant.

**Tests:**
- Unit: idempotency, retry/backoff, SSE replay/reset, rate limiter (fakeredis), redaction, scheduler lease.
- `tests/property/test_ledger.py`: a Hypothesis `RuleBasedStateMachine` checking no negative balance, monthly before top-up, one effect per source, and release to the original bucket.
- Cloud:
  - 20 concurrent reservations for the last credit: exactly one wins. The same race for the last slot.
  - A redelivery during a live lease doesn't run twice; an expired lease is reclaimed.
  - DLQ after max attempts; unknown task dead-lettered.
  - Two-tenant SSE isolation.

### P2 · Campaigns, planning, G1, occasions: FR-024–039, FR-020, FR-092–095
**Migrations:**
- `campaigns_planning`:
  - `campaign_status` enum with all 11 states.
  - `campaigns` with `brand_version_id`, a composite FK that is the FR-020 snapshot.
  - `campaign_status_history`, written by trigger.
  - `plan_versions`, with `placement check ('facebook_feed')` and budget in integer minor units plus currency.
  - `approvals`: G1–G5, scope, fingerprint, expected revision, actor, role at decision, superseded. One open approval per scope and gate.
  - `businesses.timezone`.
- `occasions`: `occasions`, `occasion_occurrences`, `business_occasions`, `occasion_overrides` (keeps the estimate), `occasion_alerts` (unique per occurrence and type). Seeds the curated regional set.
- `langgraph_checkpoints`: schema `adaura_checkpoint` and role `adaura_checkpointer`, holding the reviewed `AsyncPostgresSaver` DDL. The runtime never calls `setup()`. The checkpointer moves from P3 to P2 because G1 is a graph interrupt. Recorded as D21.

**Code:**
- **Domain:**
  - `domain/campaigns/lifecycle.py`: transition table plus `transition()`, Hypothesis-tested.
  - `domain/campaigns/approvals.py`: gate-to-role policy, fingerprint and version checks.
  - `domain/planning/{brief,fast_launch,lunar,occasions}.py`. Lunar uses tabular `islamic-civil` with the Friday epoch; 1 Shawwal 1447 = 2026-03-20. The 14-day window uses the business's local date.
- **Adapters:**
  - `adapters/ai/text.py`: `TextModel` Protocol, `GeminiTextModel` (google-genai with `response_schema`), and `FixtureTextModel`, which replays recorded JSON keyed by template version and input hash from `tests/fixtures/ai/`.
  - `adapters/checkpointer.py`: own pool through the session pooler, autocommit, `prepare_threshold=0`.
  - `adapters/{campaigns,occasions}.py`.

**Endpoints:**
- `POST /campaigns`: idempotent, 201. Needs a complete brand. Slot, snapshot and audit commit in one transaction.
- `GET /campaigns` (cursor pagination), `GET/PATCH /campaigns/{id}` (compare-and-set), `GET /campaigns/prefill` (fast launch).
- `POST C/plans` (202), `PATCH C/plans/{version}` (new version, reopens G1).
- `POST C/decisions`: generic for all gates, idempotent, with fingerprint.
- `GET/POST /occasions`, `PUT/DELETE /occasions/{id}/override`.

**Graph `campaign_creative` v1:** `load_campaign → plan_brief → validate_brief → gate_g1 → (reject → plan_brief) → awaiting_creative_input`.
- Gate nodes contain only `interrupt()`.
- On resume, the approval is reloaded from Postgres and the resume payload is never trusted.
- `workflow_runs` maps each run to its thread.

**Tasks:** interactive `campaigns.run_workflow`, interactive `campaigns.resume_workflow`, batch `planning.occasion_alerts` (daily tick).

**Tests:**
- Lunar round-trip property tests; lifecycle state machine.
- Cloud:
  - FR-020: create A, edit the brand, create B.
  - Concurrent last-slot creation.
  - An override is visible only to its own business.
  - G1 replay, and a stale version returns 409.
  - Kill the worker at the interrupt; it resumes exactly once.

### P3 · Product, model, creative generation, studio, review and G2: FR-040–065, FR-069–077, FR-094 (roadmap summary; build from the [P3 plan](2026-12-06-p3-creative.md))

**Context.**
- **What P2 already does:** a campaign ends at stage `creative_input` with an approved plan (G1).
- **What P3 adds:** turning that plan into reviewed, selected and approved content:
  1. Product images.
  2. A model and its fitting, for the on-model path only (D2).
  3. 3–5 generated visuals and at least 2 copy variants.
  4. Studio edits.
  5. AI review.
  6. G2.
- **Deferred to P4:** preparing the publishing package (FR-066–068). P4 reuses P3's Feed format rules.
- **Scope:** backend only. Every provider sits behind an adapter with a deterministic fixture. Gemini stays unverified until a key exists (D17).
- **Delivery:** four slices. Each slice gets its own approval, then one commit pushed straight to `main` with migrations, tests, docs, OpenAPI and client types, cloud evidence and green CI.

**What P3 reuses (no new infrastructure):**
- **Guards and API helpers:** `tenant_transaction`/`business_transaction`, `WritableMember` and the `EDITORS`/`APPROVERS` guards, `run_idempotent`, `ApiError`, `BILLING_ERRORS`.
- **Jobs and credits:** `enqueue_job` + `RetryPolicy`, `run_durable`/`TaskContext`/`JobFailure`, the relay's `ROUTES` table, `reserve_credits`/`settle_credits` (which already charges only the units delivered), the scheduler ticks.
- **Approvals and stages:** the `approvals` table and its guard triggers (G2 is a new gate value), the `adapters/planning.py` patterns (`workflow_run`, `set_stage(only_from)`, `load_approval`), and the campaign `stage` that drives `guide()`.
- **Model adapters:** the `adapters/ai/planner.py` pattern (Fixture/Unavailable/Gemini classes, `make_*`, error classes, prompts that keep business data in data-only sections) and the `AsyncPostgresSaver` checkpointer pool.

**Campaign stages after P3:** `creative_input → generating → content_review → content_approved`.
- **Rules:** each change uses `set_stage(only_from)`. The guide gains the matching steps. Status stays on the existing lifecycle table; P3 adds no new statuses.

#### P3.1 · Product images and creative inputs (FR-040)
- **Status:** approved, and saved in full at `docs/superpowers/plans/2026-12-05-p3-1-product-images.md`.
- **Storage (D32):** a private bucket `adaura-private`, files at `b/{business}/a/{asset}/{original|clean|preview}`. The original is never served.
- **Tables:**
  - `upload_intents`: last 10 minutes and can be used once.
  - `assets`: pending, then ready or rejected. Only the worker sets the outcome.
  - `campaign_creative_inputs`: 1–5 ready images plus one primary, with a `revision`.
- **Worker `assets.validate_upload`:** checks magic bytes and pixel limits (at least 600 px on the shortest side, at most 10,000 px a side and 40 MP), guards against decompression bombs, strips EXIF/GPS, writes a 1024 px preview and records the sha256.
- **Endpoints:** upload intents, complete, list/get/view (300 s signed URL), `GET`/`PUT /v1/campaigns/{id}/creative-input`.
- **Owner input:** the Supabase secret key goes into `api/.env`.

#### P3.2 · Model and fitting (FR-042, D2, D35)
- **Migration `models_and_fittings`:**
  - `fashion_models`, one per business. Fields:
    - `source`: `uploaded` or `generated`.
    - `asset_id`, `display_name`.
    - Uploaded models: the consent record (`consent_statement_version`, `consent_confirmed_by`, `consent_confirmed_at`).
    - Generated models: `job_id`, model and prompt version, and the description used.
    - `archived_at`.
  - `campaign_fittings`. Fields: campaign, `model_id`, product `asset_id` (the primary image), `result_asset_id`, `status` (`generated`, `accepted`, `rejected` or `superseded`), the decider and time, and `input_fingerprint`.
    - **One accepted fitting per campaign**, enforced by a partial unique index.
    - **A trigger** requires the model and assets to be ready and in the same business.
  - `assets.kind` gains `model_photo` and `generated`. Generated files are stored at `b/{business}/g/{asset}/…`, so nothing a user uploads can be mixed with them.
- **Domain `domain/creative/{models,fitting}.py`:**
  - The on-model path needs a selected model and an accepted fitting whose fingerprint matches the current primary product image and model.
  - The product-only path skips both.
  - Changing the mode, the primary product or the model supersedes the fitting.
- **Image adapter `adapters/ai/image.py`:**
  - The `ImageModel` protocol has `generate(request) -> list[GeneratedImage]` and may return 1–3 images.
  - `FixtureImageModel` builds deterministic images with Pillow: the product composited onto a background chosen by the treatment and seed, with a visible `FIXTURE` watermark. Different seeds give distinct perceptual hashes.
  - `GeminiImageModel` uses google-genai with the image model ID from settings. It sends the image inputs as bytes and passes text inside data sections. Refusals and limits are classified like the planner's.
  - `UnavailableImageModel` covers the case where AI is turned off.
- **Endpoints:**
  - `POST /v1/models/upload` with an asset plus consent. Consent is required; otherwise 422.
  - `POST /v1/models/generate`: 202, charges 4 credits (`model.generate`).
  - `GET /v1/models`.
  - `POST /v1/campaigns/{id}/fittings`: 202, charges 4 credits (`fitting.generate`).
  - `POST …/fittings/{fid}/decision` with accept or reject. This needs the Approver role and goes through `run_idempotent`.
- **Workers:** interactive `creative.generate_model` and `creative.generate_fitting`.
  - Each reserves credit before the model call and settles 1 unit after the output is stored, or 0 on a terminal failure.
- **Tests:**
  - Unit: domain rules and the fixture adapter.
  - Cloud: the API role cannot accept another business's fitting; a fitting goes stale when the primary image changes; one charge after the worker restarts.

#### P3.3 · Creative generation (FR-041, FR-043–047, FR-050–061, D33, D34)
- **Migration `creative_generation`:**
  - `generation_sets`. Fields:
    - campaign, `plan_version_id`, `input_fingerprint` (product images, fitting, brand version, plan version, tones, language), `target_visuals` (3–5, default 4).
    - `status`: `running`, `complete`, `partial`, `failed` or `stale`.
    - `job_id`, `reservation_id`, `requested_by`.
  - `creative_items`: set, `kind` (`visual` or `copy`), `slot`, `treatment`, `current_version_id`.
  - `creative_versions`. Fields:
    - item, `number`, `origin` (`generated`, `regenerated`, `edited`, `repaired`, `restored`, `recommendation`), `parent_version_id`.
    - Visuals: `asset_id`, `phash`, width and height.
    - Copy: `copy` jsonb with caption/primary text, description, hashtags, headline, CTA, language and tone.
    - `model`, `prompt_version`, `input_fingerprint`, `operation_key` (unique), `invalidated_at`, `created_by`.
    - Rows are never changed in place.
  - `format_checks`: version, `profile_version`, `outcome` (`passed`, `repaired` or `blocked`), and the findings.
- **Feed format profile `domain/creative/format_rules.py`** (D33):
  - `FACEBOOK_FEED_V1`, labeled a fixture until Meta's current documentation is checked in P4.
  - Images: 1:1 at 1080×1080 and 4:5 at 1080×1350, JPEG/PNG.
  - Text: primary text up to 125 characters recommended, headline up to 40, description up to 30.
  - CTA: one of an allowed set mapped from the objective.
  - Hashtags: at most 5.
- **Repair `domain/creative/repair.py`:** one deterministic pass. Images are center-cropped or padded to the nearest allowed ratio and resized. Text is cut at a word boundary and over-limit hashtags are dropped. Anything still failing is `blocked` (FR-061/067).
- **Overlays `domain/creative/overlays.py` + `adapters/image_processing.py`** (FR-050):
  - Discount, limited-offer and CTA overlays are rendered by Pillow, not by the model. This keeps the text exact and the brand colours and font correct.
  - Fonts: bundled OFL fonts, mapped from the brand font with a fallback for each script (Latin, Arabic/Urdu).
  - Each overlay is stored as a new `rendition` version of the item, not a new variant.
- **Visual slots** (D34):
  - **Slots:** the set has `target_visuals` slots. Each slot has its own treatment (studio, lifestyle, promotional, or the plan's scene for FR-043), its own seed and the key `creative.set:{set}:visual:{slot}`.
  - **Inputs:** the cleaned product image, or the accepted fitting for on-model campaigns, plus brand styling (FR-045).
  - **Checks for each returned image, in order:**
    1. It decodes within the limits.
    2. It passes the format check, with one repair.
    3. It is distinct: the pHash distance to the other variants and to the input is at least a configured threshold.
    4. A refusal or empty response counts as a failed attempt.
  - **Extra images** from one call can fill a failed slot only if they pass the same checks; otherwise they are dropped and never stored.
  - **Retries:** at most 2 attempts per slot and 2 × target calls in total.
- **Copy branch:**
  - The `CopyWriter` adapter (fixture and Gemini, structured JSON schema) writes at least 2 variants covering FR-051–059.
  - Inputs: the business's language (FR-056), the tones chosen in the request (FR-057), the brand voice (FR-059), and competitor context only when present (FR-060), always in data sections.
  - Output gets one corrected retry like the planner, then the format check with repair.
- **Outcome and charge:**
  - The set reserves 6 credits (`creative.set`), which is 3 visuals × 2.
  - **Complete:** at least 3 accepted visuals and at least 2 copy variants. Charge 6 and move the stage to `content_review`.
  - **Partial:** keep everything accepted, charge 2 per delivered visual, release the rest, and show the failed slots with a retry button.
  - **Retrying a missing slot** uses `creative.item_regenerate` (2 credits), so the total never exceeds 6.
  - **Failed (0 visuals):** charge 0.
  - **Copy:** included in the set's price. A copy failure makes the set partial, and the copy is retried for free once.
- **Workflow `workflows/creative.py`** (D36):
  - This is a separate graph with its own thread per set, `creative:{set}`. The parked planning threads are never migrated.
  - Nodes: `prepare` (checks G1 is current and the inputs match their fingerprints) → `visual_slots` ∥ `copy_branch` (LangGraph `Send` fan-out) → `join` → `settle` → `review_items` (P3.4) → `gate_g2` interrupt (P3.4).
  - Each node first reuses versions already saved under its `operation_key`. A restart therefore repeats no completed slot and adds no charge.
- **Worker:** interactive `creative.generate_set`, which uses `run_durable` and `RetryPolicy(max_attempts=3)`. Credits follow the planning-runtime pattern: reserve on the first attempt and settle once in `_close`/`_give_up`.
- **Endpoints:**
  - `POST /v1/campaigns/{id}/generations` with `{target_visuals?, tones[], expected_revision}`, from stage `creative_input`. Returns 202 with `job_id` and `set_id`. A missing fitting on the on-model path or missing inputs returns 409.
  - `GET /v1/campaigns/{id}/generations[/{set}]` with items, versions, check outcomes and signed preview URLs.
  - `POST …/generations/{set}/retry-missing`.
- **Tests:**
  - Unit: the fixture image adapter's distinctness; a slot model that returns 1, 2, 3 or 0 images; the set rules with a Hypothesis test over every mix of slot outcomes, checking the charge never exceeds 6 and partial means fewer than 3; the format rules on both sides of each limit; repair; overlays; copy schema validation.
  - Graph: kill the run after one slot completes, resume, and confirm the IDs are kept and there is 1 settlement. Test both ends, 3 and 5.
  - Cloud: product-only and on-model sets end to end on the fixture adapters, plus the restart test above. The API role cannot write `creative_versions`.

#### P3.4 · Studio, review and G2 (FR-048/049, FR-062–065, FR-069–077, FR-094)
- **Migration `content_review`:**
  - `content_reviews`. Fields:
    - `version_id`, `score` (check 1–10), `explanation`.
    - Exactly one `recommendation` (text and kind), held in single columns so there can never be two.
    - `brand_findings` (language, tone, visual style), `channel_findings`, `policy_advisory` (labeled "AdAura advice, not Meta's review decision").
    - Reviewer model and prompt version, `plan_version_id`, brand version.
  - `recommendation_decisions`: `accepted` or `rejected`, the actor, and the new version for an acceptance.
  - `content_selections`: campaign, `visual_version_id`, `copy_version_id`, `revision`.
  - The `approvals` gate gains `G2`, with scope set to the selection fingerprint.
- **Domain `domain/creative/{studio,review,invalidation}.py`:**
  - **Edit:** a manual copy edit makes a new version (`edited`).
  - **Restore:** makes a new version (`restored`) that points to the restored one. History is never deleted (FR-065/094).
  - **Invalidation (pure function):**
    - A change to the mode, the product images, the model or the fitting marks every set `stale` and withdraws G2.
    - A material plan edit already withdraws approvals. Its sets also become `stale`.
    - A change to the selected version, or a new current version of a selected item, withdraws G2 and needs a new review.
    - A brand edit has no effect, because the brand is snapshotted (FR-020).
- **Reviewer adapter `adapters/ai/reviewer.py`:** a fixture plus Gemini structured output.
  - A bad output gets one retry; after that the item is `review_failed` and G2 is blocked.
  - Every generated, edited or regenerated version gets a review automatically, at no charge. Reviews are part of the set or regeneration price.
- **Endpoints:**
  - `POST …/items/{item}/versions`. Body: `{action: edit|regenerate, copy?, expected_version}`. Regenerating costs 2 credits and returns 202. The other variants stay as they are (FR-049/063).
  - `POST …/items/{item}/restore`.
  - `PUT …/selection` with `expected_revision`. A selection must be current, reviewed and not blocked (FR-048/064).
  - `GET …/reviews`.
  - `POST …/reviews/{id}/recommendation` with accept or reject (FR-076). Accepting costs 2 credits (`item_regenerate`) and returns 202. Rejecting changes nothing.
  - `GET …/items/{item}/history`.
  - G2 goes through the existing `POST /v1/campaigns/{id}/decisions` endpoint with `gate=G2` (Approver role). The approval rechecks that every selected version is current, reviewed and unblocked, and the fingerprint. A stale approval returns 409 (FR-077).
- **Graph:** *superseded on 8 December 2026 by [D42](../../agent/ALIGNMENT.md):* G2 is a database gate, not a `gate_g2` interrupt. The approval row and the move to `content_approved` are one transaction, and no thread waits. `content_approved` is still the point where P4 builds the package, which must read the approved versions through `approved_content` (`api/adaura/adapters/selections.py`).
- **Tests:**
  - Unit: invalidation over the full table of changes; scores are refused outside 1–10; exactly one recommendation; restoring keeps history.
  - Matrix: a row for every route.
  - Cloud:
    - Select, reload and review the same version.
    - G2 with an unreviewed or superseded version returns 409.
    - A viewer cannot approve, and business B gets 404.
    - Kill the worker at the G2 interrupt; it resumes exactly once.

#### P3 decisions to record in ALIGNMENT
- D32: storage.
- D33: `FACEBOOK_FEED_V1` fixture profile.
- D34: variant slots, retries, distinctness and per-visual charging.
- D35: model consent and fitting acceptance.
- D36: a separate creative graph with one thread per set, and reviews included in the price.

**P3 security additions to THREAT-MODEL:**
- Image parsing as an attack surface.
- The reach of the Supabase secret key.
- Originals are never served.
- Consent for model photos, and deleting them when archived.
- Prompt injection through brand or competitor text, which stays in data sections.
- Generated files are kept apart from uploads.
- Signed URLs are issued only after authorization.

**P3 owner inputs:**
- The Supabase secret key (P3.1).
- Optional, for live checks only: a Gemini key with the image model ID.
- The defaults and decisions are in the [P3 plan](2026-12-06-p3-creative.md). Where this summary differs on charging, partial sets or G2, that plan wins.

### P4 · Meta connections, package, G3, publish saga, lifecycle: FR-006–015, FR-066–068, FR-078–091, FR-095
**Before any G3 code (owner's condition C on the P3.4 plan, 8 December 2026):** the P4 plan states at its top whether G3 is a graph interrupt (as G1) or a database gate (as G2, D42), and why. It also decides what a locked campaign's selection does when an input changes, checks `facebook_feed.v1` and `meta_policy.v1` against Meta's current documentation, and decides on an automatic check for text or logos drawn into a picture.

**Migrations:**
- `meta_connections`:
  - `oauth_states`: hashed, single use, 10 minutes, bound to user, business, redirect and operation.
  - `meta_discoveries`.
  - `meta_connections`: unique per business and ad account.
  - `meta_credentials`: wrapped DEK, nonce, ciphertext and key version. The API cannot select it. Writes go through `store_meta_credential`; only the worker reads.
  - `publishing_identities`, `campaigns.meta_connection_id`.
- `publishing`:
  - `packages`: sealed, with fingerprint and `placement check ('facebook_feed')`.
  - `publish_operations`.
  - `publish_steps`: unique per operation, step and target, with states planned/attempted/confirmed/absent/ambiguous.
  - `remote_mappings`: configured, effective and observed status plus `observed_at`.

**Code:**
- **Domain:**
  - `domain/identity/meta_connections.py`: scopes, eligibility, account slot reused on reconnect.
  - `domain/publishing/{package,saga,placement}.py`. The payload is Feed only: `publisher_platforms=['facebook']`, `facebook_positions=['feed']`. The effective placement is checked after creation.
- **Adapters:**
  - `adapters/crypto.py`: envelope AES-256-GCM with `ADAURA_TOKEN_KEYS` and `ADAURA_TOKEN_KEY_ACTIVE`. AAD is `business|connection|purpose`. Includes a rewrap job.
  - `adapters/meta/client.py`: `MetaMarketingApi` Protocol, `GraphMetaApi` with a pinned `META_GRAPH_VERSION`, and `FakeMetaApi`. The fake is a stateful store with fault injection: timeout after success, ambiguous outcome, rejection, review transitions. Recorded shapes go in `tests/fixtures/meta/`.

**Endpoints:**
- `POST /meta/connect`.
- `GET /callbacks/meta`: public. Checks the one-time state and the initiator's current Owner membership, then exchanges the code on the server.
- `GET /meta/discoveries/{id}/accounts`.
- `POST/GET /meta/connections`, `POST …/{id}/reconnect`, `DELETE …/{id}` (keeps mappings).
- `POST C/packages`, `GET C/packages/{id}/previews`.
- G3 (Owner) rechecks role, write mode, scopes, Page and fingerprint.
- `GET C/publish-operations/{id}`, `POST …/retry` (Owner).

**Tasks:**
- publish `publishing.run_saga`: preflight, then ensure campaign, ad set, image, creative and ad. Each is created paused, and its step is persisted before the call. Then verify placement and move to Submitted.
- publish `publishing.reconcile`: a 5-minute tick plus a sweep of ambiguous steps.
- publish `publishing.activate`: rechecks write mode; a read-only business stays paused.
- batch `identity.check_connections` (FR-012) and `ops.rewrap_credentials`.
- Graph v3 adds `build_package → gate_g3 → enqueue_publish`. The saga stays outside LangGraph because it has no model calls (D22).

**Tests:**
- Lost response then retry reuses the ID.
- An ambiguous outcome never creates again.
- Partial failure keeps the IDs and moves to Failed.
- Hypothesis interleavings.
- Crypto round-trip, wrong AAD, rotation.
- OAuth state replay, wrong user, and membership removed before the callback.
- Cloud: a duplicate G3 click creates one operation; a stale package returns 409.

### P5 · Insights, reporting, alerts, digest, G4, G5: FR-096–118, FR-127
**Migrations (`performance`):**
- `insight_snapshots`: explicit nulls, query definition version, provider revision, account timezone. Unique per equivalent import.
- `return_scenarios`.
- `decline_alerts`: unique per item, rule version and window.
- `digests`: unique per business and week.
- `optimization_proposals`, `proposal_targets`.

**Code (`domain/performance`):**
- `metrics.py`: `Measured | Unavailable`, Decimal CTR/CPC/CPM.
- `windows.py`.
- `decline.py` (D7): 2 × 7 complete days, at least 1,000 impressions each, prior CTR above 0, a drop of at least 20% (inclusive), 7-day cooldown.
- `scenarios.py` (D3).
- `budget.py`: same currency, period and unit; at most 10% per target; no zero baseline; 24 h expiry.
- `digest.py`: facts only go to the model.

**Endpoints:**
- `GET C/insights`, `PUT C/return-scenario`, `GET C/recommendations`.
- `POST C/replacements`.
- `POST/GET /budget-proposals`.
- G4 and G5 through `C/decisions` (Owner).
- `GET /workspace` dashboard completed (FR-127).

**Tasks:**
- batch `performance.ingest_insights`: 6 h tick, key `insights:{conn}:{resource}:{window}`.
- batch `performance.evaluate`, `performance.weekly_digest`, `performance.expire_proposals`.
- publish `publishing.apply_replacement`: the new ad is created paused, goes through review, is activated, then the old ad is paused and both are verified.
- publish `publishing.apply_budget`: read every target, void the proposal on drift, apply decreases first, read back each leg, keep confirmed legs.
- Graph `replacement` v1: `reserve → generate_item → format_check → review → gate_g4 → enqueue_publish | keep_current`.

**Tests:**
- Missing versus zero metrics, as property tests.
- Decline boundaries: exactly 20%, 19.99%, 999 impressions.
- A duplicate import is ignored.
- Budget drift voids the proposal; a failure on the second leg leaves the first visible; a replay doesn't apply twice.
- A rejected replacement keeps the old ad serving.

### P6 · Paddle billing: FR-128–140
**Migrations (`billing_sync`):**
- `paddle_customers`, `checkout_sessions` (custom-data nonce), `subscriptions.last_event_at`.
- Worker-only definer functions:
  - `apply_paid_period`: monthly grant keyed by the period, plus expiry of the previous allocation.
  - `grant_top_up`: keyed by the transaction.

**Code:**
- `domain/billing/{paddle_events,capacity}.py`: ordering by `occurred_at`, read-only on renewal failure, recovery, and FR-140 capacity.
- `adapters/paddle.py`: `PaddleHttp`, `FakePaddle`, and a raw-body HMAC `Paddle-Signature` verifier with timestamp tolerance. Recorded payloads go in `tests/fixtures/paddle/`.

**Endpoints:**
- `GET /billing/plans`.
- `POST /billing/checkout`, `/billing/top-ups`, `/billing/portal`: Owner, short-lived, sandbox price IDs validated on the server.
- `POST /webhooks/paddle`: verify, write to the inbox, enqueue, then 200. A browser return grants nothing.

**Tasks:** batch `billing.process_paddle_event` and `billing.reconcile_subscriptions` (daily).

**Tests:**
- Duplicate and out-of-order events converge.
- Monthly credits are used before top-ups across a period rollover.
- After a renewal failure, every mutating route returns 403 `read_only` (a matrix column), while reads and the Owner's billing recovery still work. Recovery reopens writes.
- FR-139 portal plan switching stays a provider blocker until a sandbox exists.

### P7 · Integrated evidence
- `api/loadtests/locustfile.py` plus a seed script for 2 businesses × 100 campaigns and 20 readers. Targets: p95 under 750 ms for lists, under 1 s to accept a job, events under 5 s.
- `docs/agent/RESTORE-DRILL.md`:
  - The adapter guard `ADAURA_EXTERNAL_WRITES=off` disables external effects.
  - Verify asset hashes, ledger sums, remote mappings and open gate threads.
  - Rebuild the queues from outbox and jobs.
- A full authenticated ZAP scan and threat-model sign-off.
- PROGRESS gets one evidence row per FR, labeled `fixture`, `cloud`, `sandbox` or `provider`.
- Cloud Run and worker/scheduler service definitions are committed but not provisioned.

## Cross-cutting rules
- **Security:**
  - Trust boundaries:
    - Browser → API: Clerk JWT.
    - Public callbacks: signature or one-time state.
    - API → DB: `adaura_api` with RLS.
    - Workers: `adaura_worker`.
    - Checkpointer: its own role and schema.
    - Providers: reached only through adapters.
  - Tokens, the Storage key and Paddle secrets never enter queues, checkpoints, logs or responses.
  - Unknown and foreign IDs both return 404.
  - Model prompts keep competitor text and user text in data-only sections.
- **Reliability:**
  - Idempotency keys on the API, and operation keys on jobs, outbox, reservations and the ledger.
  - The transactional outbox.
  - Leases with a token and heartbeat.
  - A reconciler for leases, holds, ambiguous publish steps and connections.
  - Retries with jitter that honor `Retry-After`.
  - A DLQ with alerts; a non-empty publish DLQ is critical.
- **Maintainability:**
  - Pure domain, enforced by import-linter.
  - Every adapter behind a Protocol, with fakes in `tests/fakes/`.
  - Explicit `operation_id` on every route, and an OpenAPI drift check.
- **Decision records** (appended to ALIGNMENT as each lands):
  - D17: adapter-first with fixtures
  - D18: security CI
  - D19: token cryptography
  - D20: rate limits
  - D21: checkpointer moved to P2
  - D22: saga outside LangGraph
  - D23: sandbox catalog v1
- **Per-PR handoff (AGENTS.md):** README, PROGRESS (evidence level), the DATA-AND-API contract section, THREAT-MODEL, regenerated OpenAPI and client types, and migrations applied to `AdAura` with the advisor clean.

## Verification (every milestone PR)
From `api/`:
```
uv run --frozen ruff check adaura tests
uv run --frozen mypy adaura
uv run --frozen lint-imports
uv run --frozen pytest -m 'not integration' --cov=adaura --cov-branch
uv run --frozen pytest -m integration        # ADAURA_RUN_CLOUD_TESTS=1, runtime-role URLs, Upstash URL
uv run --frozen pytest tests/security tests/property
```
- Export OpenAPI, then run `pnpm api:check` in `client/`.
- Supabase security and performance advisors.
- The security workflow: pip-audit, pnpm audit, Semgrep, CodeQL, gitleaks and ZAP.
- `docker compose up` smoke run: API, three pools, scheduler/relay.
- CI green on the PR.
- Live checks are not part of this plan until accounts exist: Gemini, Meta and Paddle via their probes, and Clerk invitations on the dev instance.

## Risks
- Using the LangGraph checkpointer through the Supabase pooler (session mode only).
- Upstash Streams reclaim semantics.
- SSE connection limits on Cloud Run.
- Nano Banana model IDs and refusals.
- Meta App Review and Graph has no idempotency keys, so we rely on correlation names plus a readback search.
- Paddle portal plan switching (FR-139).
- The fixture-only evidence ceiling until provider accounts exist.
