# P3.2 plan: model and fitting

**Status:** proposed on 7 December 2026, awaiting the owner's approval to start coding.
**Milestone:** P3 · Model, product, creative and review.
**Requirements:** FR-042, D2, with decisions D35 (consent and fitting acceptance), D37 (AI cost metering) and the spend-guard part of D40.
**Spec:** the approved [P3 plan](2026-12-06-p3-creative.md), section "P3.2 · Model and fitting". Where this plan adds detail or differs, the difference is listed under "What differs from the approved P3 plan".
**Delivery:** backend only, one commit pushed to `main` after the full local gate and the cloud run.

## Goal

A campaign that shows the garment **on a model** can pick a model (an uploaded photo with recorded consent, or a generated one), generate a fitting of its main product image on that model, and have an Owner or Editor accept or reject the result. A **product-only** campaign skips all of it. Every AI call is metered and capped.

## What you get at the end

- A model library per business: upload a photo with consent, or generate a model from a description.
- A fitting per campaign: generated from the selected model and the main product image, then accepted or rejected by a person.
- A readiness answer for each campaign: what is still missing before content can be generated (P3.3 will read it).
- The cost of each paid action shown before the click, and credits held before any work starts.
- A record of every AI call with its estimated cost, and daily caps per business and for the whole platform.

## What differs from the approved P3 plan

| # | Approved plan said | This plan | Why |
| --- | --- | --- | --- |
| 1 | "Holds on dead jobs are released by the **existing** 5-minute reconciler." | No such reconciler exists in the code. P3.2 **builds it**. | A worker that dies for good leaves the job failed by the job reconciler, but its credit hold stays held forever. Found while reading the code for this plan. |
| 2 | Models had no status. | A generated model has `generating → ready / failed`. An uploaded model is `ready` at once. | Generation is a background job, so the row needs a state while it runs. |
| 3 | The quote endpoint and `rate_version` arrive in P3.3. | A small quote endpoint for single operations arrives now, and paid requests accept `rate_version`. | The screen contract asks to "show the cost before a billable job" on the model screen. P3.3 extends the same endpoint to sets. |
| 4 | "The worker rechecks the hold, the role and the read-only mode." | The worker rechecks the hold and read-only mode. It does not recheck the requester's role. | The plan's own P3.3 table says a job whose requester was removed still runs, because the work was approved and paid for. One rule for both. |
| 5 | "A global cap writes an operator notification." | It writes an error log line with a fixed event name. | There is no operator role or inbox yet. Alerting on that event is P7. |
| 6 | Not stated. | A fitting may be requested while the campaign is Draft or Review, at any stage. P3.3 generation still needs G1 and an accepted fitting. | The fitting depends on the model and the product image, not on the plan. This matches how product images already work. |
| 7 | Not stated. | The consent statement also confirms that everyone in the photo is an adult. | Generating fitted images of a real person needs their consent, and never a minor. |

## Decisions for you to confirm

1. **Consent statement v1** (shown before a model photo can be used; the wording is yours to change):
   > "I confirm that I have the right to use this photo in advertising, that every person shown in it has agreed to that, and that every person shown is an adult. I understand AdAura will use the photo to generate images of my products on this person."
2. **Spend-guard caps** (placeholders until real cost is measured; they are settings):
   - 200 AI calls per business per UTC day.
   - USD 5.00 estimated AI cost per business per UTC day.
   - USD 50.00 estimated AI cost for the whole platform per UTC day.
3. **Credit rates stay as seeded:** `model.generate` 4 and `fitting.generate` 4, both sandbox placeholders.
4. **A fitting delivered after its inputs changed is charged.** If the product image or model changes while a fitting is being generated, the finished image is stored, marked superseded and charged, the same rule the approved plan uses for sets. A change noticed before the model call costs nothing.
5. **An archived model's files are deleted after 30 days.** Fitting results made from it stay, because they are campaign content.

## Provider facts (checked on 7 December 2026 against the installed `google-genai` 1.75.0)

- Image generation goes through `generate_content` with `response_modalities=["IMAGE"]` and an `ImageConfig` (aspect ratio).
- Input images are sent as inline bytes with `Part.from_bytes`.
- A blocked result can arrive three ways, and all three are treated as `model_refused`:
  - a finish reason of `SAFETY`, `PROHIBITED_CONTENT`, `BLOCKLIST`, `SPII`, `RECITATION`, `IMAGE_SAFETY`, `IMAGE_PROHIBITED_CONTENT`, `IMAGE_RECITATION`, `IMAGE_OTHER` or `NO_IMAGE`;
  - a block reason on the prompt;
  - a normal finish with no image part.
- Token counts come from `usage_metadata` (`prompt_token_count`, `candidates_token_count`).
- The request timeout in `HttpOptions` is in **milliseconds**: 60,000 for the 60-second limit.
- `models.get` answers 404 for a model that does not exist.
- **Not verified:** any live call. There is no Gemini key. The Gemini adapter is unit-tested against a fake client only, and all evidence is labeled `fixture`.

## Data: migration `models_and_fittings`

**`assets` changes.**
- `kind` gains `model_photo` (an upload) and `generated` (written by a worker).
- An uploaded file keeps the path `b/{business}/a/{asset}/…`. A generated file uses `b/{business}/g/{asset}/clean.{ext}` and `preview.jpg`, so nothing a user uploads can be mixed with model output.
- A generated asset has no original and no declared type or size. The checks on those columns become conditional on `kind`.
- New column `removed_at`: set when the files were deleted. A removed asset has no view link.
- A generated asset is inserted by the worker already `ready`, with its job. The insert trigger allows that only with no acting user, a job of the same business, and `kind = 'generated'`. It takes `created_by` from the job. The API still can only create pending uploads.
- One generated asset per job (unique index), which is what makes a rerun reuse the first result.

**`fashion_models`** (one row per model, under RLS).

| Column | Notes |
| --- | --- |
| `display_name` | 1–80 characters |
| `source` | `uploaded` or `generated` |
| `status` | `generating`, `ready` or `failed` |
| `asset_id` | The model image. Required once `ready`. One model per asset. |
| `consent_statement_version`, `consent_confirmed_by`, `consent_confirmed_at` | Required for `uploaded`, by a check. The confirming user comes from the transaction, not the request. |
| `description` | For `generated`: `{appearance, pose, direction}` |
| `job_id`, `model`, `prompt_version`, `failure_code` | For `generated`. Only the worker can set them. |
| `archived_at`, `files_removed_at`, `revision` | Archive is one-way. |

**`campaigns.model_id`:** nullable, with a same-business foreign key. The API may update it.

**`campaign_fittings`** (under RLS).

| Column | Notes |
| --- | --- |
| `campaign_id`, `model_id`, `product_asset_id` | What was fitted. Same-business foreign keys. |
| `input_fingerprint` | sha256 of the model, its image and the product image. Set by the API. |
| `status` | `generating`, `generated`, `accepted`, `rejected`, `superseded` or `failed` |
| `result_asset_id`, `model`, `prompt_version`, `failure_code` | Only the worker can set them. |
| `job_id` | Unique. |
| `requested_by`, `decided_by`, `decided_at`, `revision` | The deciding user comes from the transaction. |

- **One accepted fitting per campaign** and **one generating fitting per campaign**, each by a partial unique index.
- **Insert trigger:** the model is ready and not archived; the product image is a ready `product` asset.
- **Decision trigger:** only `generated → accepted | rejected`, only by an Owner or Editor (`AD007` otherwise), and only once.
- **Allowed status changes** are fixed in the trigger:
  - API: `generated → accepted | rejected | superseded`, `accepted → superseded`.
  - Worker: `generating → generated | failed | superseded`.

**`ai_usage`** (D37, append-only). One row per model call, including failed ones.

| Column | Notes |
| --- | --- |
| `business_id`, `job_id`, `operation_key`, `attempt` | Which work made the call |
| `capability` | `plan`, `image`, `copy`, `review` or `edit` |
| `provider`, `model` | `fixture` rows are kept too, at zero cost |
| `input_tokens`, `output_tokens`, `image_count`, `latency_ms` | From the provider's response |
| `outcome` | `ok`, `refused`, `rate_limited`, `error` or `invalid_output` |
| `estimated_usd_micros`, `price_table_version` | Cost estimate and the price list it used |

- Only the worker inserts. Members of the business can read their own rows. No update or delete.
- `ai_spend_today()` returns three numbers for the caps: this business's calls and cost today, and the platform's cost today. It is a definer function that returns totals only, never another business's rows.

**Reconciler functions** (worker only, return IDs only, like `stalled_jobs`):
- `orphaned_reservations(limit)`: holds still `held` whose job failed more than 5 minutes ago.
- `orphaned_generations(limit)`: models and fittings still `generating` whose job failed.
- `models_to_purge(limit)`: models archived more than 30 days ago whose files are still stored.

## Rules (pure code, `domain/creative/` and `domain/billing/`)

- **`models.py`**
  - `CONSENT_VERSION = "model-consent.v1"` and its text.
  - A consent with the wrong version or `confirmed: false` is refused as `consent_required`.
  - A model description: `pose` is `standing_front` or `standing_three_quarter`; `appearance` up to 120 characters; `direction` 1–500 characters; no control characters and no URLs.
- **`fitting.py`**
  - `fitting_fingerprint(model_id, model_asset_id, product_asset_id)`.
  - `readiness(mode, model, primary_image, fittings)` answers `ready` plus what is missing (`model`, `product_image`, `fitting`). Product-only is always ready for this step. On a model needs a selected, ready, unarchived model and an accepted fitting whose fingerprint matches the current model and main image.
  - `request_fitting(...)` refuses `not_on_model`, `fitting_inputs_missing`, `fitting_in_progress` or `content_locked`.
  - `decide(status, decision, is_current)` refuses `already_decided`, `fitting_stale` or `not_decidable`.
- **`domain/billing/ai_prices.py`**: a dated price list (`PRICE_TABLE_VERSION = "2026-12-06"`) per model, for tokens and images. An unknown model is priced at the dearest known model, so the caps still work. The fixture models cost nothing.
- **`domain/billing/spend_guard.py`**: `check(spend, caps, now)` answers allowed, `ai_budget_reached` with the next UTC midnight, or `ai_paused`.

## Image model adapter (`adapters/ai/image.py`)

The same pattern as the planner: a protocol with fixture, unavailable and Gemini implementations, chosen by `ADAURA_AI_PROVIDER` and an optional `ADAURA_IMAGE_PROVIDER` override.

- **Request:** a purpose (`model` or `fitting`), fixed instruction text written by us, the business's text in data sections that the system instruction says never to follow, the input images as bytes, and a seed.
- **Result:** 0 to 3 images, the model name, the prompt version and the token usage.
- **Errors:** `model_rate_limited` (retried), `model_unavailable` (retried, includes a timeout), `model_refused` (not retried), `model_gone` (the pinned model does not exist; not retried).
- **Fixture:** deterministic images drawn with Pillow from the inputs and the seed, with a visible `FIXTURE` mark. It can be scripted to return 0–3 images or raise, so every branch is testable.
- **Gemini:** the model ID comes from `ADAURA_GEMINI_IMAGE_MODEL` (a placeholder default until models are selected, D41). 60-second timeout. At worker start it asks whether the model exists and logs a clear error if not.
- **Every returned image is re-checked** by the same code as an upload (decode within limits, re-encode, strip metadata, make a preview). Model output is never stored as received.

## Endpoints

Every write needs an `Idempotency-Key` and a writable business. Another business's ID is 404.

| Route | Who | Behavior |
| --- | --- | --- |
| `GET /v1/models/consent` | Any member | The current consent statement and its version. |
| `POST /v1/models/upload` | Owner, Editor | `{asset_id, display_name, consent: {statement_version, confirmed}}` → 201. The asset must be a ready `model_photo` upload. |
| `POST /v1/models/generate` | Owner, Editor | `{display_name, appearance?, pose, direction, rate_version?}` → 202 `{model, job_id}`. Holds `model.generate`. |
| `GET /v1/models`, `GET /v1/models/{id}` | Any member | The library. Archived models are left out unless `include_archived=true`. |
| `POST /v1/models/{id}/archive` | Owner, Editor | `{expected_revision}`. Supersedes fittings that used the model. |
| `PUT /v1/campaigns/{id}/model` | Owner, Editor | `{model_id, expected_revision}` (`null` clears it). Supersedes fittings made with another model. |
| `POST /v1/campaigns/{id}/fittings` | Owner, Editor | `{rate_version?}` → 202 `{fitting, job_id}`. Uses the selected model and the main product image. Holds `fitting.generate`. |
| `GET /v1/campaigns/{id}/fittings` | Any member | The selected model, the main image, the fittings newest first, and `readiness`. |
| `POST /v1/campaigns/{id}/fittings/{fitting_id}/decision` | Owner, Editor | `{decision: accepted \| rejected, expected_revision}`. Accepting supersedes the previous accepted fitting in the same transaction. |
| `GET /v1/billing/quote?operation=` | Any member | `{operation, credits, rate_version, available, affordable}` for `model.generate` or `fitting.generate`. Holds nothing. |

Changes to P3.1 routes:
- `POST /v1/assets/upload-intents` takes `kind` (`product` by default, or `model_photo`).
- `GET /v1/assets` takes `kind` and lists uploads only by default.
- `GET /v1/assets/{id}/view` works for generated assets and refuses a removed one.
- `PUT …/creative-input` and a change of presentation mode supersede fittings that no longer match.

**Order of checks on a paid request:** role and read-only mode → request rules → spend guard (429 `ai_budget_reached` with `Retry-After` and `resets_at`, or 503 `ai_paused`) → provider is on (503 `generation_unavailable`) → `rate_version` matches (409 `quote_changed`) → hold the credits, write the row, the job and the outbox message in one transaction (402 `insufficient_credits` with `required` and `available`). A refusal at any step holds nothing and queues nothing.

## Workers (`workers/creative.py`, interactive pool, 3 attempts)

`adaura.creative.generate_model` and `adaura.creative.generate_fitting` share one flow:

1. Load the row and its job. If this job already stored an image, skip to step 6.
2. Recheck: the hold exists, the business is writable, the caps allow a call, and (for a fitting) the fingerprint still matches. A refusal fails the job, releases the hold and charges nothing.
3. Download the checked copies of the inputs.
4. Call the image model, then write the `ai_usage` row in its own short transaction, whatever the outcome.
5. Re-check the first valid image and store its clean copy and preview under `g/`. The asset ID is derived from the job ID, so a rerun writes the same paths.
6. In one transaction: insert the generated asset, set the row to `ready` or `generated` (or `superseded` if the inputs changed during the call), settle 1 credit unit and finish the job.

- Rate limits, timeouts and outages are retried with backoff. After the last attempt, or on a refusal or invalid output, the row is `failed` with a reason, the hold is released and nothing is charged.
- No transaction is open during storage calls, the model call or image work.
- The planning worker is updated to write an `ai_usage` row for each planner call.

**Scheduler ticks added:**
- `reconcile_reservations` every 5 minutes: releases orphaned holds and marks orphaned generations failed. It never touches a hold whose job is queued, running, retrying or succeeded.
- `purge_archived_models` daily (only when storage is configured): deletes the files of models archived more than 30 days ago and marks the assets removed.

## Edge cases

| Case | Behavior |
| --- | --- |
| Upload a model without consent, with `confirmed: false`, or with an old statement version | 422 `consent_required`. |
| The asset for a model upload is a product image, still pending, rejected, or already used by another model | 422 `asset_not_usable`. |
| Model photo with GPS data | Stripped like any upload. The original is never served. |
| Model or fitting endpoints on a product-only campaign | 409 `not_on_model`. Its readiness is `ready`. |
| Fitting requested with no selected model, an archived model, or no main product image | 409 `fitting_inputs_missing`, naming what is missing. |
| Fitting requested while one is generating | 409 `fitting_in_progress`. The same idempotency key replays the first answer. |
| Not enough credits | 402 with `required` and `available`. Nothing queued or held. |
| Rate changed since the quote | 409 `quote_changed` with the current rate. |
| A daily cap is reached before the request | 429 `ai_budget_reached` or 503 `ai_paused`. Nothing held. |
| A cap is reached between the request and the worker's call | The job fails with `ai_budget_reached`. 0 charged. |
| AI provider off | 503 `generation_unavailable` before any credit is held. |
| The model refuses, or returns no image | `failed` with `model_refused`. 0 charged. The person can change the description and try again. |
| The model returns several images | The first valid one is kept; the rest are dropped and never stored. |
| The returned image is corrupt, too small or too large | Treated as no image: `failed` with `model_output_invalid`. 0 charged. |
| Rate-limited, timeout or 5xx | Retried, up to 3 attempts. Then `failed`, 0 charged. |
| The worker dies after storing the image, before settling | The rerun finds the stored image for the job, reuses it and settles once. |
| The worker dies for good | The job reconciler fails the job; the new tick releases the hold and marks the row `failed`. |
| A message delivered twice | The job lease and the unique job on the row give one run and one charge. |
| The main product image or the model changes during generation | Noticed before the call: `failed`, 0 charged. Noticed after: stored, `superseded`, charged (decision 4). |
| Accept a fitting that is no longer current | 409 `fitting_stale`. |
| Accept twice | The same idempotency key replays. A second, different decision is 409 `already_decided`. |
| Accept while another is accepted | The old one becomes `superseded` in the same transaction; the unique index is the backstop. |
| Mode switched to product-only, then back | Fittings are superseded at the switch. A new fitting is needed. |
| Archive a model that campaigns use | Allowed. Their fittings become `superseded` and readiness shows what is missing. |
| Select an archived or still-generating model | 409 `model_not_ready`. |
| Campaign past Draft and Review | 409 `content_locked` for the model, the fitting and the decision. |
| Viewer, removed member, read-only billing | 403, 403, 403 `read_only`. Reads still work. |
| View link for a removed asset | 404 `asset_removed`. |
| A description containing a URL, control characters or "ignore your instructions" | The first two are 422. Any text stays in a data section; a unit test checks the prompt layout. |

## Review focus

The cases most likely to bite that the list above could still miss. Each gets its own test:

1. **Two decisions racing on one campaign** (accept fitting A and accept fitting B at once): exactly one stays accepted.
2. **A generation request racing a model change:** the fitting row and the campaign's model can never disagree unnoticed, because the fingerprint is rechecked by the worker and at the decision.
3. **The reconciler racing a slow but alive worker:** a hold is released only when the job is `failed`, never while it has a lease.
4. **Cap arithmetic at midnight UTC:** a call at 23:59:59 and one at 00:00:00 count toward different days, and `resets_at` is never in the past.
5. **A model output that is a valid image of the wrong kind** (animated, CMYK, with metadata): it goes through the same re-encode as uploads, so nothing of the provider's file is stored as received.

## Tasks

Each task ends green on its own tests. One commit at the end, after the full gate.

| # | Task | Main files | Proven by |
| --- | --- | --- | --- |
| 1 | Migration, applied to the cloud test project, advisors checked | `supabase/migrations/…_models_and_fittings.sql`, `tests/unit/test_migrations.py` | Pinned version; cloud tests in task 9 |
| 2 | Pure rules: consent, description, fingerprint, readiness, decisions, prices, spend guard | `domain/creative/{models,fitting}.py`, `domain/billing/{ai_prices,spend_guard}.py` | `test_model_rules.py`, `test_fitting_rules.py`, `test_ai_prices.py`, `test_spend_guard.py` with Hypothesis for readiness, the caps and price estimates |
| 3 | Image adapter (fixture, unavailable, Gemini) and settings | `adapters/ai/image.py`, `settings.py`, `.env.example` | `test_image_model.py`: distinct seeds, scripted 0–3 images, every blocked finish reason, timeout in milliseconds, the prompt layout |
| 4 | Usage store, spend reads and planner metering | `adapters/ai_usage.py`, `adapters/ai/planner.py`, `workers/planning.py` | `test_ai_usage.py`, the updated planning tests |
| 5 | Model and fitting stores, with supersession wired into creative input, mode and archive | `adapters/{models,fittings}.py`, `adapters/assets.py`, `adapters/campaigns.py` | Cloud tests in task 9 (Postgres adapters are covered there, like the others) |
| 6 | Routes and the quote | `api/routes/{models,fittings,billing}.py`, `api/routes/assets.py`, `api/main.py` | `test_model_routes.py`, `test_fitting_routes.py`; a row per new route in the endpoint matrix |
| 7 | Worker tasks, relay routes and the two ticks | `workers/{creative,tasks,relay,scheduler}.py` | `test_creative_worker.py`: every outcome, a crash after storing, a duplicate message; `test_scheduler.py` |
| 8 | Guide text for the on-model path | `domain/campaigns/guide.py` | `test_plan_rules.py` |
| 9 | Cloud tests as the runtime roles, with real Storage and the queue | `tests/integration/test_models_cloud.py` | See "Cloud evidence" |
| 10 | Docs, OpenAPI and client types, the full gate, commit and push | README, PROGRESS, DATA-AND-API, THREAT-MODEL, ALIGNMENT (D35, D37, part of D40) | CI green on `main` |

## Cloud evidence to collect

As `adaura_api` and `adaura_worker`, on the fixture image model:

- Upload a model with consent → select it → generate a fitting → accept it → readiness is `ready`. One credit unit charged per stored image.
- A redelivered job is a duplicate: same image, one charge.
- Changing the main image makes the accepted fitting stale: readiness reports `fitting`, and accepting the old one is refused.
- Business B sees no models, fittings or usage of business A, and gets 404 for its IDs.
- Direct SQL as the API role cannot: mark a model or fitting generated, set its result, insert a generated asset, write `ai_usage`, or decide as a Viewer.
- Direct SQL as the worker cannot: decide a fitting, or insert a model.
- A hold whose job failed is released by the tick; a hold whose job is running is left alone.
- A planner call writes one `ai_usage` row.
- One model generation and one fitting delivered through the real queue (outbox → relay → Redis → interactive worker process), after the lesson from P3.1.

## Security notes for the threat model

- A model photo shows a real person: consent is recorded with who confirmed it and when; the original is never served; files are deleted 30 days after archiving.
- The API cannot create or alter AI output, and the worker cannot approve anything.
- Text from the business reaches the model only in data sections.
- Model output is re-encoded before it is stored.
- The spend guard limits what a stolen session or a bug can cost.
- `ai_usage` and the cap totals are tenant-scoped; the global total is a single number.

## Not in this slice

- Live Gemini evidence and model selection (needs your key).
- Final credit rates (need measured cost, the credit price and your margin).
- Generation of ad visuals and copy (P3.3), and review, studio and G2 (P3.4).
- Frontend.

## Owner inputs

- Confirm the five decisions above, or change them.
- Still open from P3.1: add `ADAURA_SUPABASE_URL` to `api/.env`, and point `ADAURA_REDIS_URL` at a Redis that is running.
- Optional: a Gemini key and candidate model IDs, for labeled live checks.
