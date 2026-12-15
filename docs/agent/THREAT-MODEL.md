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
| Clerk, Paddle and Gemini secrets | Environment locally; Azure Key Vault when deployed, one secret per value, readable only by the identity that needs it (D45) | Impersonation of the platform |
| Product images (originals, checked copies, previews) | Private Supabase Storage bucket `adaura-private` | Unreleased products, and location or device data in photo metadata |
| Supabase secret key | Environment locally; Azure Key Vault when deployed; read by the storage adapter and the backup job | It bypasses row-level security for the whole project |
| Queue messages and progress events | Redis (Upstash in development, VM-A in the MVP) and Postgres | Integrity of background work |
| Backups (database dumps and file copies) | Private Azure Blob container, Entra ID only (no shared keys) | A copy of every tenant's data |
| Release control (registry push, run-command, Terraform state) | GitHub environment `mvp`, the OIDC deploy identity, the state storage account | Whoever holds it runs code with every runtime secret |

## Trust boundaries

1. **Browser → API.** Clerk session JWT (RS256, issuer and `azp` checked) and an active organization. Each request resolves a local membership.
2. **Provider → API (webhooks and callbacks).** Every payload is signed (Svix for Clerk, `Paddle-Signature` in P6) or carries a one-time hashed state (Meta OAuth in P4).
3. **API → Postgres.** `adaura_api` role. RLS reads the transaction-local `adaura.business_id` and `adaura.user_id`.
4. **Workers and scheduler → Postgres.** `adaura_worker` role. Business-scoped transactions; cross-tenant scans go only through definer functions that return IDs.
5. **API and workers → Redis.** Queue streams, wakeups and rate-limit keys. Redis holds only references, never secrets or tenant data.
6. **Workers → providers.** Reached only through adapters (enforced by import-linter and Semgrep).
7. **Deployment (Azure MVP, D45).** GitHub Actions reaches Azure through OIDC, and Terraform runs from the owner's PC. The API and the VMs reach Key Vault, the registry, Log Analytics and Blob through their own managed identities.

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
| **S** Forged Paddle webhook or a browser "success" return | `verify_paddle`: HMAC-SHA256 of `ts:raw_body`, constant-time compare, several `h1` for rotation, 300 s tolerance, checked before the body is parsed; replay blocked by the inbox's unique event ID. A checkout return grants nothing; only the worker grants, keyed on Paddle IDs (D52) | `test_paddle_signature.py`, `test_billing_routes.py`, matrix `test_signed_paddle_webhooks_refuse_unsigned_bodies` |
| **T/E** A signed event naming another business, or a dashboard-made transaction | The business comes from a `checkout_sessions` row that the API created for that business (and price); otherwise `unmatched`, no grant. Prices come from the catalog on the server, never from the browser | `test_billing_worker.py`, `test_billing_cloud.py` (forged checkout ID) |
| **E** A live Paddle key configured by mistake | Settings and the secret script refuse keys without `pdl_sdbx_apikey_`; the adapter's base URL is the sandbox | `test_deploy_settings.py::test_only_a_paddle_sandbox_key_is_accepted` |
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
| **T/E** The API marking an upload safe, or the worker inventing one | Column grants keep `status` and every file fact off `adaura_api`. `adaura_worker` cannot insert an asset. A trigger allows one decision per asset and one job link | `test_assets_cloud.py` (the API role cannot decide or delete an asset; the worker cannot insert or re-decide) |
| **T** Reusing or racing an upload intent | The intent expires 10 minutes after creation by trigger and is used once (`AD006`). `complete` locks the asset and its intent | `test_assets_cloud.py` (reuse refused); `test_asset_rules.py` (expiry) |
| **T** Another business's image, or an unchecked one, in a campaign | The image rows are under RLS. A deferred trigger checks at commit that each is a ready product image of the same business, 1 to 5 with one primary | `test_assets_cloud.py` (direct SQL attempts refused) |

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
| **D/T** A hostile image (decompression bomb, malformed file, wrong type) | Decoding runs only in the worker, never in the API. The check caps the download at 10 MB, compares the first bytes with the declared type, reads the header size before decoding (40 megapixels, 10,000 px a side), sets Pillow's bomb limit as an error, limits concurrent decodes, and stores only a re-encoded copy | `test_image_processing.py`, `test_asset_worker.py`; cloud rejections with reasons |
| **I** Location, device or author data in photo metadata | The served copies are re-encoded without EXIF, GPS, XMP or ICC data after the orientation is applied. The original is never served and has no view route | `test_image_processing.py`; cloud test reads the stored copy |
| **D** Uploads left behind fill storage | The sweep deletes originals of uploads pending for 24 hours and of rejected uploads after their link expires | `test_asset_worker.py`, `test_scheduler.py`; cloud sweep helpers |
| **T** Double charge, or free work, for one generated image | One credit hold per job key, made before the job is queued. The worker stores the image under an ID derived from the job, records it, and then delivers, charges and ends the job in one transaction. A rerun finds the stored image and makes no second call. A refusal or final failure releases the hold | `test_creative_worker.py` (crash after storing, duplicate message, every failure); `test_models_cloud.py` (one charge per stored image, duplicate job) |
| **T** A worker or API role faking an AI result | Only the worker can finish a generation, once, and only with the generated asset its own job made (`23514`). The API role has no grant on any outcome column and cannot write `ai_usage` | `test_models_cloud.py` (plain SQL as both roles) |
| **D** Credits held forever by a worker that died | `reconcile_holds` fails the orphaned row and releases the hold five minutes after its job failed. It reads failed jobs only, so a live job's hold is never touched | `test_creative_worker.py`; `test_models_cloud.py` (grace period; the release after five minutes with `ADAURA_RUN_SLOW_CLOUD_TESTS=1`) |
| **D** Runaway AI spend | Daily caps per business (calls and estimated cost) and for the platform, checked in the API before credits are held and in the worker before each call. Every call writes an append-only usage row priced from a dated table; an unlisted model is priced at the dearest rate | `test_spend_guard.py`, `test_ai_prices.py`, `test_model_routes.py`, `test_models_cloud.py` |
| **T** Double charge, or free work, for a generation set | One hold per visual slot, made with the job. A slot is delivered, charged and marked ready in one transaction under a key unique per job and slot, so a rerun finds the stored version. Closing locks the campaign and the set and releases what is still held | `test_generation_worker.py` (duplicate message, lost thread, retry, outage on the last attempt); `test_generation_cloud.py` (a second process finishes the set with one settlement, for 3 and 5 visuals) |
| **T** A role faking or rewriting generated content | Only the worker inserts versions and format checks, and no role can update or delete them. Only the worker closes a running set; the API role cannot mark a slot ready. The checkpoint schema and the purge functions are closed to the API role | `test_generation_cloud.py` (plain SQL as both roles refused with `42501`) |
| **D** A set left running by a worker that died | `reconcile_holds` closes it from what it delivered once its job has failed; a job that is queued, running or retrying is never touched | `test_generation_sweep.py`; `test_generation_cloud.py` |
| **D** A worker killed by the operating system during a model call | The job stays claimed by the dead worker until its five-minute lease ends; until then another delivery is dropped and no sweep touches the job, its set or its holds. After the lease the scheduler queues the job again and the next attempt continues the same thread: slots already delivered keep their versions and charges, and only the missing ones run | `test_generation_cloud.py` (a real worker process killed with two calls in flight, the real lease waited out, then a scheduler and a worker process finish the set) |
| **D** Checkpoints and progress events growing without limit | A daily tick deletes those of runs ended over 30 days ago; a run waiting at a gate is never deleted | `test_scheduler.py`; `test_generation_cloud.py` |
| **D** Database connections exhausted through the session pooler | Each process has a fixed pool size. One stack is limited to 13 of the pooler's 26, and only the interactive consumer opens the checkpoint pool | `test_worker_hardening.py` |
| **T** A library upgrade changing the checkpoint tables unnoticed | A test compares a fingerprint of the installed LangGraph migrations with the pinned DDL | `test_worker_hardening.py` |

### 5. Redis

| Threat | Control | Proof |
| --- | --- | --- |
| **I** Tenant data in Redis | Messages carry IDs only, and wakeups carry "1". Postgres stays the source of truth | Code review; `adapters/events.py` |
| **D** Redis outage | Rate limits and stream slots fail open with a warning, and SSE falls back to polling. Queues recover from the outbox and reconciler | `test_guards.py::test_an_unreachable_limiter_admits_the_request` |
| **D** Queue keys evicted | The queue Redis runs with eviction off. Rate limits may use a separate cache Redis (`ADAURA_CACHE_REDIS_URL`) | Upstash config (eviction off) |
| **T** Replicas of one pool sharing a consumer name, mixing their pending messages | Each process reads under its own name: host, process ID and a random part, because containers can share the first two | `test_worker_hardening.py` |
| **D** A broker setting that stops every worker from reading. taskiq-redis logs a refused consumer group only at debug level, and the worker then fails on its first read | The group's start position is the fixed stream ID `0`, checked by a unit test. Cloud tests start real worker and scheduler processes and wait for a job to finish | `test_worker_hardening.py`; `test_foundation.py`, `test_references_cloud.py` and `test_assets_cloud.py` (queue delivery) |

### 6. Providers (P2 onward)

| Threat | Control | Status |
| --- | --- | --- |
| **T** Prompt injection through competitor or user text | Untrusted text is placed in data-only prompt sections, and the system instruction says never to follow instructions inside them. Output is validated against the plan rules; objective, occasion and placement are forced from the campaign; a human approves G1 | Planning: closed in P2.3 (`test_planner.py`). Copy and images: **open**, P3 |
| **I** A photo of a person used without consent | A model cannot be made from a photo unless the request confirms the current consent statement. The database stamps who confirmed it and when, from the transaction's user, and refuses an uploaded model without a checked model photo. An archived model's files are deleted after 30 days | `test_model_rules.py`, `test_model_routes.py`, `test_models_cloud.py` |
| **T** Prompt injection through a model description or product text | The fixed rules and task text come first. Each value the business typed goes into its own data section whose closing tag cannot be forged; names and descriptions refuse URLs, control and zero-width characters | `test_image_model.py`, `test_model_rules.py` |
| **T** Trusting what an image model returns | Every returned image goes through the same check as an upload (type, size and pixel limits, bomb limit) and only a re-encoded copy is stored, apart from uploads under `g/` | `test_creative_worker.py`, `test_models_cloud.py` |
| **T** Prompt injection through the scene, brand or competitor text in generation | The same data-section layout as the planner, for the image and the copy prompts. Text output is checked against the Feed rules in code: links, control and zero-width characters are removed or the variant is dropped, and the language and tone are set from the request, not from the model | `test_copy_writer.py`, `test_image_model.py`, `test_format_rules.py` |
| **T** A generated visual that is the product photo or a copy of a sibling | Each picture is compared by perceptual hash with the product photo and with every delivered sibling, inside the delivering transaction | `test_generation_worker.py` |
| **T** Broken or misleading overlay text | Overlay text is drawn by our own code from the request, never by a model. It is cleaned and length-limited, Urdu is refused where it cannot be shaped, and the result is format-checked again | `test_overlay_rules.py`, `test_image_processing.py`, `test_studio_worker.py` |
| **T** Prompt injection through an edit instruction | The instruction is 3 to 300 characters, refuses links, control and zero-width characters, and reaches the edit model only inside its own data section (`edit_request`). The fixed task says to change only what is asked, keep the garment and add no text or logos. The result is checked like any generated picture and a person still approves the content | `test_studio_rules.py`, `test_image_model.py`, `test_studio_worker.py` (fixture evidence; no live edit call yet) |
| **T** A member's own text bypassing the Feed rules | A manual edit is checked by the API before anything is queued and again by the worker, the only writer of versions. A member's words are never repaired silently: every rule broken is returned as a finding | `test_studio_rules.py`, `test_studio_routes.py`, `test_studio_cloud.py` |
| **T** A restored picture that is not the old one | The file is copied and compared with the sha256 recorded when it was stored; a missing or changed file fails the action with `version_unavailable` | `test_studio_worker.py`, `test_studio_cloud.py` |
| **T** Two actions overwriting each other, or an action on content that changed | One running operation per item (unique index). The worker stores a result only if, under the campaign, set and item locks, the item still shows the version the member saw and the set still matches the campaign. The database repeats the checks on insert and lets only the worker end an operation, once | `test_studio_worker.py`, `test_studio_cloud.py` |
| **D** Free actions or failed paid actions used to spend AdAura's money | Generation and free-edit rate limits per user, one running action per item, 50 versions per item, at most two counted model calls per paid action, and the daily AI caps | `test_studio_routes.py`, `test_studio_worker.py`, endpoint matrix |
| **E** Approving content without a person, or content nobody saw | G2 is inserted only by the API role for an acting Owner or Editor; the worker has no insert grant. `guard_approval` rechecks the role, a standing G1, the stage, the selection's revision and the fingerprint of exactly what is selected, shown and reviewed. A decision on an older revision or fingerprint answers 409 `stale_approval` | `test_selection_routes.py`, `test_review_cloud.py` (roles, `AD005` to `AD007`, `42501`) |
| **T** An approval left standing over changed content | Withdrawal is done by database triggers in the transaction that made the change (new shown version, changed selection, stale set, new plan), with an audit row and its reason. Two invariants are asserted after every step of the cloud tests; the SQL fingerprint is compared with the Python one | `review_desk.py` (`Desk.sound`), `test_review_cloud.py`, `test_review_retry_cloud.py`, `test_selection_rules.py` (state machine) |
| **T** A reviewer answer that is wrong, oversized or hostile | The answer is read strictly (sub-scores 1 to 10, every criterion, no links or hidden characters, lengths cut); the score, the one recommendation and the caps are computed by our code; the database refuses a score outside 1 to 10 and a second ending of a review. An unreadable answer gets one corrected call, then `review_invalid` | `test_review_rules.py`, `test_reviewer.py`, `test_review_worker.py`, `test_review_cloud.py` |
| **T** Prompt injection through reviewed content or through a recommendation | The plan, the brand and the item reach the reviewer in data sections. A recommendation passed back to a model is cleaned, capped at 200 characters and sent in a data section like a member's instruction. The score never approves anything (LI-5) | `test_reviewer.py`, `test_review_routes.py` |
| **I** A policy flag read as Meta's decision | Flags name only rules of the fixed checklist `meta_policy.v1`, never block, and are always returned with "AdAura advice, not Meta's review decision" | `test_review_rules.py`, `test_review_routes.py` |
| **D** Reviews used to spend AdAura's money, or retried all day against a used-up quota | Reviews count against the daily AI caps; 5 reviews per version, 50 versions per item, 30 free actions a minute; a crop, an overlay and a restore cost no model call; a failed review is retried only at its stored `retry_at` (daily limits at their reset time), and after a daily-quota answer the worker process makes no review call until then | `test_review_queue_rules.py`, `test_review_worker.py`, `test_review_retry_cloud.py` |
| **I** Meta token disclosure | Envelope AES-256-GCM. The AAD is `business|connection|purpose`. The API cannot select the credentials; only the worker decrypts | **open**: P4 |
| **T** Duplicate external effect after a timeout | A step is persisted before each call, followed by a readback search and reconciler. An ambiguous step is never re-created | **open**: P4 |
| **E** Misuse of the Supabase secret key | Only `adapters/storage.py` reads it. It is sent in the `apikey` header to the configured project host over HTTPS, never logged, queued or returned, and storage errors carry no URL. The settings accept only an `https://<ref>.supabase.co` address | `test_storage.py`, `test_worker_hardening.py` |
| **I** Reading another business's files | The bucket is private with no `storage.objects` policies. Paths are built from the caller's own rows, and a view link is signed for 300 s only after the row is read under RLS | Live check on 6 December 2026 (anonymous and public reads refused); `test_assets_cloud.py` (business B gets 404) |
| **T** Overwriting a stored upload, or uploading another type | A signed upload link accepts one new file at one path. The bucket refuses other MIME types and files above 10 MB, and the worker checks the bytes again | Live check on 6 December 2026; `test_assets_cloud.py` (second upload refused) |

### 7. Deployment and hosting (Azure MVP, D45)

Controls are written in `infra/azure/` and `.github/workflows/deploy.yml`. **None is verified on Azure yet**; the checks are listed in [DEPLOYMENT.md](DEPLOYMENT.md) under "Verification still to do".

| Threat | Control | Proof |
| --- | --- | --- |
| **S** A fork, branch or other workflow deploys | The federated credential accepts only `repo:<repo>:environment:mvp`. The environment requires the owner's approval and allows only `main`. No Azure password exists | `deployer.tf`; environment rules set by the owner |
| **E** The deploy identity used beyond releases | `Reader` on the resource group, `AcrPush`/`AcrDelete` on the registry, `Contributor` on the API app only and `Virtual Machine Contributor` per VM. Terraform runs only from the owner's PC | `deployer.tf` |
| **T** A foreign or mutable image deployed | `deploy.sh` accepts only our registry, pinned by digest. The API and both VMs run the same digest | `infra/azure/vm/deploy.sh` |
| **I** Secrets in images, state, logs or readable files | Container Apps uses Key Vault references. The VMs read secrets into `/run` (memory, root-only); Docker keeps the containers' environment in root-only config on the OS disk, which Azure encrypts at rest. Terraform stores only the placeholder `unset`, and the password script prints nothing | `fetch-secrets.sh`, `secrets.tf`, `set-db-passwords.ps1` |
| **I/E** One process reading another's secrets | One managed identity per runtime, with `Key Vault Secrets User` per secret | `secrets.tf` |
| **S/T** Redis reached from outside | Bound to the private IP and loopback, with a password. The NSG allows 6379 only from the API subnet and the VM subnet, and there is no public IP | `network.tf`, `redis.conf` |
| **E** Inbound access to the VMs | No public IP and no inbound rule. The SSH key exists only in Terraform state. Administration uses run-command, recorded in the Activity log | `network.tf`, `vms.tf` |
| **I** Backups leaking | Private container with shared keys off; only VM-A's identity writes; 14-day retention | `backup.tf` |
| **D** Credit or free limits exhausted | Budget emails at 50% and 100% of $6 a month. The subscription stops at $0 instead of billing. Scale caps and a daily log cap | `monitoring.tf`, `main.tf`, `api.tf` |

## Accepted risks

- **Accepted dependency advisories (13 December 2026).** The Security workflow's `pip-audit` ignores PYSEC-2026-4403, -4404, -4405 and -4406, four memory-safety and key-substitution flaws in orjson 3.13.0, the newest release, with no fixed version. AdAura never imports orjson. It arrives through `langgraph-checkpoint-postgres`, `langgraph-sdk` and `langsmith`, and only LangGraph's Postgres store, its SDK client and LangSmith tracing import it; AdAura uses none of them (tracing is off), and the checkpointer and graph code we run do not. So no request or job passes data through orjson. **Remove the IDs** in `.github/workflows/security.yml` when Dependabot proposes a fixed orjson, in the same change; also re-check if AdAura starts using the LangGraph store, the SDK or LangSmith.
- **Redis traffic inside the VNet is not encrypted** in the Azure MVP. It stays on the private network, and the password and the NSG are the controls. Managed Redis with TLS is a paid-launch item.
- **Migrations and backups use the `postgres` URL** until a migration role and a read-only backup role exist (open follow-up in PROGRESS).
- **Rate-limit fail-open.** A Redis outage removes throttling until it recovers. Availability is preferred, and the outage is logged.
- **SSE authorization at connect.** A stream is authorized once. Membership is then rechecked every 60 s and the stream is capped at 15 minutes. Clerk tokens live 60 s, so closing at token expiry would reconnect every minute.
- **Coverage limit of the unit ZAP scan.** CI scans the real middleware and validation without data, so data routes answer 503 and ZAP's generic server-error rule is ignored. The job instead fails on any other 5xx in the API's access log. The authenticated scan against seeded data is P7.
- **Public source.** The repository is public (owner decision, 5 December 2026). Security rests on no secret ever being committed (gitleaks over the full history on every PR, and a pre-commit hook), least-privilege workflow tokens, no `pull_request_target` workflows, and no repository secrets exposed to fork pull requests. Vercel skips Dependabot branches.
- **Provider adapters are fixture-only** until accounts exist (D17). Evidence is labeled `fixture`. The one exception is the Gemini text adapter for ordinary input (see the copy writer entry below).
- **Signed upload link in the idempotency record.** A replayed `POST /v1/assets/upload-intents` returns the stored answer, which holds the upload link. The record is readable only inside the same business and user, the link accepts one file at one path, and the intent expires after 10 minutes.
- **A view link works for anyone who holds it** until it expires after 300 s. It is issued only to a current member of the business.
- **The spend caps are soft.** Calls already in flight when a cap is reached still finish, so a day can end above the cap by at most the workers' concurrency.
- **An unreferenced generated image can remain.** When a job stores an image and then fails for good, the asset and its files stay without a model or fitting pointing at them. They are counted in the business's storage and are not served anywhere.
- **A first generation request's role is checked at the route only.** The database checks tenancy and every later move, and refuses a Viewer reopening a set; the endpoint matrix proves the route guard. Plan and fitting requests follow the same convention.
- **The copy writer is verified live for ordinary input only.** On 7 December 2026 the Gemini copy adapter wrote usable text in English, Roman Urdu and Urdu (`test_gemini_copy_live.py`). The prompt-injection case is **not verified against the provider**: eight calls in a row whose business text told the model to ignore its instructions were answered 503 `UNAVAILABLE`, while five ordinary calls in the same minutes were answered, and then the free daily quota ran out. Whether that is chance or the provider's answer to such text is unknown. Our own defenses do not depend on it: the text stays in data sections, and every variant must pass the Feed rules, which refuse links and control characters (unit tests). A 503 is treated as an outage: the job retries, then fails with nothing charged and nothing stored.
- **A model call in flight when a worker is killed is not metered.** The usage row is written when the call returns, so a call the provider may still bill leaves no row. The loss is at most the worker's slot concurrency for each killed process, and the retried attempt is metered as usual (`test_generation_cloud.py`).
- **A failed paid action costs the customer nothing and AdAura up to two model calls.** Someone can ask again and again for an edit that fails (`not_changed`, `not_distinct`). The generation rate limit, one running action per item, the version limit and the daily caps bound it.
- **Nothing checks an edited picture for text or logos the model drew.** The fixed task forbids them and the person approving the content is the control. An automatic check is a P4 follow-up.
- **A file can stay in storage with no row.** When a studio job uploads a picture and stops before its transaction, the next attempt stores the picture again under a new path. The first file is not served anywhere.
- **A picture or a text can try to steer its own score.** Text inside a picture, or a caption, may tell the reviewer to score it high. The score is advice and never approves anything; our caps (language, unverified number, format) are computed in code; a person approves at G2. How far a real model can be steered is not measured yet (model selection).
- **Nobody can approve content while the reviewer is down or a daily limit is reached.** The review is strictly required (owner's decision). Failed reviews are retried by themselves at their reset time.
- **A good score and no policy flag do not mean Meta will accept the ad.** The checklist and the Feed profile are fixtures until P4 checks them against Meta.
- **Picture editing and text rewriting are unverified against Gemini.** Both prompts (`image.edit.v1`, `copy.revise.v1`) are proven with fixtures only, until billing is on.
- **Gemini image generation is unverified.** The adapter is written, and the configured key lists the model, but a live call returns a quota error (no image quota on the free tier, 7 December 2026). Evidence for generation is `fixture` and `cloud` only.
- **Storage keeps a late upload for up to 3 hours.** Supabase upload links last 2 hours, longer than the 10-minute intent. A file sent after rejection is removed by the sweep.
