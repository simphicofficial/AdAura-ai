# P3.3 plan: creative generation

**Status:** proposed on 7 December 2026, awaiting the owner's approval to start coding.
**Milestone:** P3 · Model, product, creative and review.
**Requirements:** FR-041, FR-043–047, FR-050–061, with decisions D33 (Feed format profile), D34 (variant slots and charging), D36 (creative workflow), D39 (retention) and the rest of D40 (set quote, partial sets).
**Spec:** the approved [P3 plan](2026-12-06-p3-creative.md), section "P3.3 · Creative generation". Where this plan adds detail or differs, the difference is listed under "What differs from the approved P3 plan".
**Delivery:** backend only, one commit pushed to `main` after the full local gate and the cloud run.

## Goal

A campaign with an approved plan and ready inputs can ask for one **generation set**: 3 to 5 distinct ad visuals and at least 2 copy variants, each checked against the Facebook Feed format. The merchant sees the price first, pays only for what is delivered, and can retry what is missing or add a text overlay to a visual.

## What you get at the end

- A quote for a set before the click, then one request that produces the visuals and the copy in the background.
- Every visual and copy variant stored as a version with its origin, model, prompt version and format check.
- Honest outcomes: `complete`, `partial` ("2 of 4 delivered") or `failed`, with a reason on every missing slot and an optional "retry missing".
- Discount, limited-offer and call-to-action overlays drawn by our own code in the brand colour.
- A set marked `stale` when the plan, the images, the model or the fitting change after it was made.
- Progress events per slot on the existing event stream.
- Clean-up ticks for old checkpoints and old progress events.

The campaign then rests at stage `content_review`. Review scores, studio edits, selection and the G2 approval are P3.4.

## What differs from the approved P3 plan

| # | Approved plan said | This plan | Why |
| --- | --- | --- | --- |
| 1 | Inputs may change while a set is running; the set becomes stale and what was delivered is charged. | While a set is running, the campaign's inputs are **locked**: creative input, model, mode, material campaign fields, plan edits and fitting requests or decisions answer 409 `generation_in_progress`. The worker still rechecks at the end, which covers archiving a model. | The merchant would otherwise pay for images they can no longer use. Planning already works this way (`plan_in_progress`). |
| 2 | Extra images from one model call fill other failed or pending slots. | The first image that passes is kept; extras are dropped, as in P3.2. | Slots run at the same time, so handing one slot's extra to another would need cross-slot coordination. The prompt asks for exactly one image, so extras are rare. |
| 3 | The request carries one `rate_version`. | It carries a `quote_token` that names every rate in the quote (`creative.visual@1+creative.copy_set@1`). | A set is priced by two operations, and one number cannot name two versions. |
| 4 | A fourth treatment `scene` built from "the plan's scene". | Three treatments (studio, lifestyle, promotional). An optional `scene` text on the request sets the background of the lifestyle visuals. | The plan has no scene field, and with a fourth treatment a 3-visual set could not cover studio, lifestyle and promotional (FR-044). |
| 5 | The copy retry is free once per set, then costs a copy unit. | The copy set is charged **once per set**, the first time 2 variants are delivered, whether on the first run or a retry. | Charging on delivery already gives this. At today's rate of 0 there is no difference; the rule matters once copy is priced. |
| 6 | Set reads return signed preview links. | Set reads return asset IDs. The existing `GET /v1/assets/{id}/view` issues the link. | One tested place issues links, and reading a set does not depend on Storage being up. |
| 7 | Overlays listed twice: a P3.3 endpoint answering 201, and a P3.4 worker action answering 202. | One endpoint in P3.3, rendered by a worker, answering 202. P3.4's studio actions reuse it. | Image decoding never runs in the API (revision 2, fix 2). |
| 8 | An image can be `blocked` after repair. | Repair always produces a valid size unless padding would cover more than 40% of the result. Only that case is `blocked`. | Cropping or padding to an allowed ratio always succeeds otherwise, so the rule needed a concrete limit. |
| 9 | Crop "around the product's bounding box when known". | Centre crop only. | Nothing detects the product's position yet. |
| 10 | A material campaign edit resets the stage only from `plan_review` or `creative_input`. | It also resets from `content_review`, and marks the sets stale. | Found in the code: without this, content made from an old brief would stay current. |
| 11 | The retention tick deletes checkpoints through the checkpoint pool. | A worker-only database function deletes them. | The scheduler has no checkpoint pool, and adding one would raise the connection budget. |
| 12 | Not stated. | Images sent to the model are first reduced to at most 2048 px on the long side. This also applies to P3.2 fittings. | Up to five 10 MB images in one request would exceed the provider's request size and the worker's memory. |
| 13 | Not stated. | A new set may be requested from `creative_input` or `content_review`. | Asking for more options after seeing the first set is normal use. Each set is paid on its own. |

## Decisions for you to confirm

1. **Defaults:** 4 visuals per set (3 to 5 allowed), 3 copy variants asked for (2 needed), 2 counted attempts per visual slot, distinctness threshold 10 of 64.
2. **Rates (sandbox placeholders):** `creative.visual` 2 credits and `creative.copy_set` 0. A 4-visual set costs 8. `creative.set` is retired; its row stays for history.
3. **Tones** a member can pick (1 or 2 per request): `warm`, `playful`, `elegant`, `bold`, `festive`, `urgent`, `minimal`, `trustworthy`. With none picked, the plan's tone is used.
4. **Overlay wording:** the defaults are English (`{percent}% OFF`, `Limited offer`, and the call-to-action label such as `Shop Now`). A member can type their own text, in Urdu too. I will not write Urdu marketing wording myself.
5. **Two font files added to the repository**, both under the SIL Open Font License: Inter (Latin) and Noto Nastaliq Urdu, downloaded from the Google Fonts repository on GitHub, about 1.5 MB together. Approving this plan approves that download.
6. **Retention:** checkpoints of runs that ended more than 30 days ago and progress events older than 30 days are deleted daily. A run waiting at a gate is never touched.

## Facts checked for this plan (7 December 2026)

- `credit_reservations.quoted_credits` must be above 0, so an operation priced at 0 holds nothing and `reserve_credits` returns no hold. The copy unit therefore needs no hold today.
- One generated asset per job is enforced by a unique index. A set makes several images in one job, so the index must change.
- Storage uploads replace an existing file, so a repeated attempt can write the same path.
- The interactive worker has 3 database connections and 1 checkpoint connection. Two slots at a time fit inside that.
- `langgraph` 1.2.25 with `langgraph-checkpoint-postgres` 3.2.1 is installed. Checkpoint tables are pinned and compared in a test already.
- Pillow's text shaping (Raqm) is **not** available on this Windows machine and is available on Linux (CI and the worker image). The existing test for it is Linux-only. Urdu overlay tests are Linux-only for the same reason.
- No new Python dependency is needed. The perceptual hash is a 64-bit difference hash written with Pillow.
- **To check at build time:** the Gemini limit on the total size of inline images in one request, and that `response_json_schema` behaves for the copy schema as it does for the planner.
- **Not verified:** any live Gemini image call (the key's project has no image quota). All evidence in this slice is labeled `fixture` or `cloud`.

## Data: migration `creative_generation`

**Changes to existing tables.**
- `assets`: new column `output_slot` (0 by default). The unique index becomes one generated asset per `(job, output_slot)`.
- `operation_rates`: add `creative.visual` (2) and `creative.copy_set` (0); retire `creative.set`.
- `orphaned_generations` also returns sets still `running` whose job failed.
- `workflow_runs` is reused as it is, with `subject_type = 'generation_set'`.

**`generation_sets`** (under RLS).

| Column | Notes |
| --- | --- |
| `campaign_id`, `plan_version_id`, `fitting_id`, `brand_version` | What the set was made from. Same-business foreign keys. `fitting_id` is null for product-only. |
| `input_fingerprint` | sha256 of the plan version, brand version, mode, the ordered product images with the main one, and the accepted fitting. Set by the API. |
| `target_visuals`, `tones`, `language`, `scene` | The request. `scene` is up to 200 characters. |
| `status` | `running`, `complete`, `partial`, `failed` or `stale` |
| `job_id`, `requested_by`, `revision` | The job is the one running now; a retry replaces it. |

- **One running set per campaign**, by a partial unique index.
- **Insert trigger:** the campaign is Draft or Review, its G1 approval stands for that plan version, and the fitting (if any) is the accepted one.
- **Status changes** are fixed in a trigger. API: `complete | partial | failed → running` (retry missing) and `complete | partial | failed → stale`; it never touches a running set. Worker: `running → complete | partial | failed | stale`.

**`creative_items`** (one row per slot, under RLS).

| Column | Notes |
| --- | --- |
| `set_id`, `kind`, `slot` | `visual` or `copy`. Unique per set. Created by the API with the request. |
| `treatment` | `studio`, `lifestyle` or `promotional`, for visuals |
| `status` | `pending`, `ready`, `failed` or `blocked` |
| `attempts`, `failure_code` | Counted model calls and the last reason. Worker only. |
| `current_version_id` | The version shown. Worker only in this slice. |

**`creative_versions`** (append-only: no update or delete grant).

| Column | Notes |
| --- | --- |
| `item_id`, `number`, `origin`, `parent_version_id` | `origin` is `generated`, `repaired` or `overlay` in this slice. The full list from the approved plan is in the check so P3.4 needs no change. |
| `asset_id`, `phash`, `width`, `height`, `aspect` | Visuals. The asset must be a generated one from the same job. |
| `copy` | Copy: `{primary_text, headline, description, hashtags, cta, language, tone}` |
| `overlays` | Up to one of each kind, with the exact text drawn |
| `model`, `prompt_version`, `operation_key`, `job_id`, `created_by` | `operation_key` is unique: it is what makes a rerun reuse a result. |

**`format_checks`** (append-only): `version_id`, `profile` (`facebook_feed.v1`), `outcome` (`passed`, `repaired` or `blocked`), `findings`.

**Grants.** The API inserts sets and items and changes only a set's status as listed above. Everything a model or a renderer produced is written by the worker. Members read their own business's rows.

**Retention functions** (worker only, return counts): `purge_ended_threads(limit)` and `purge_progress_events(limit)`.

## Rules (pure code, `domain/creative/`)

- **`format_rules.py`**: `FACEBOOK_FEED_V1`, labeled a fixture until it is checked against Meta's documentation in P4.
  - Images: 1080 × 1080 (1:1) or 1080 × 1350 (4:5), JPEG or PNG.
  - Text: primary text up to 125 characters, headline up to 40, description up to 30, 0 to 5 hashtags.
  - CTA by objective: sales `SHOP_NOW`, `ORDER_NOW`, `GET_OFFER`; traffic `LEARN_MORE`, `SHOP_NOW`; awareness `LEARN_MORE`; engagement `LEARN_MORE`, `SIGN_UP`. The first is the default.
  - Text must contain no URL, no control or zero-width characters, and no run of more than 3 emoji.
  - Script: Urdu copy is mostly Arabic script; English and Roman Urdu copy is mostly Latin.
- **`repair.py`**: one pass.
  - Image: resize to 1080 wide when the ratio is within 1% of an allowed one. Otherwise crop the centre to the nearest allowed ratio when that removes at most 15% of the picture, else pad with the brand colour (white when there is none).
  - Text: cut at a word boundary, drop hashtags past 5, remove disallowed characters.
- **`generation.py`**
  - `treatments(target, brand_treatment)`: studio, lifestyle, promotional, then the brand's treatment for slots 4 and 5.
  - `set_fingerprint(...)` and `request_set(...)`, which refuses `plan_not_approved`, `inputs_missing`, `fitting_required`, `generation_in_progress`, `content_locked` or `invalid_request`.
  - `outcome(visuals_ready, copy_ready, stale)` gives the set status and the next stage (table below).
  - `distinct(candidate, siblings, source)`: Hamming distance of at least 10 to every delivered sibling and to the input image.
  - `similar_copy(a, b)`: normalized text similarity above 0.9 counts as the same variant.
- **`overlays.py`**: the kinds, their fixed positions (discount badge top right, offer band at the top, call-to-action pill at the bottom), text limits (40 characters), a contrast fallback when the brand colour is too light or dark, and the share of the picture the overlays cover (a warning above 20%).

| Visuals ready | Copy variants ready | Set status | Stage after |
| --- | --- | --- | --- |
| 3 or more | 2 or more | `complete` | `content_review` |
| 1 or more | 1 or more, below the line above | `partial` | `content_review` |
| 1 or more | 0 | `partial` | `creative_input` |
| 0 | any | `failed` | `creative_input` |
| any, inputs changed | any | `stale` | `creative_input` |

## Adapters

- **`adapters/ai/image.py`** gains the purpose `visual`, one fixed task text per treatment, and an aspect ratio on the request. The fixture already gives distinct pictures for distinct seeds.
- **`adapters/ai/copy.py`** (new): the `CopyWriter` protocol with fixture, unavailable and Gemini implementations, chosen by `ADAURA_AI_PROVIDER` and the `ADAURA_TEXT_PROVIDER` override.
  - The request: language, tones, objective, product, the plan's audience, message and hashtags, the occasion tag, the brand voice, and competitor notes when there are some. Everything a business or a website wrote goes into data sections.
  - The result: up to 3 variants following a JSON schema, with token counts. Each variant has a caption, a short product description, a headline, a call to action allowed for the objective, and hashtags drawn from the product, brand and objective, with the occasion's tag added when there is one (FR-051–055).
  - The fixture writes deterministic variants in the requested language and can be scripted to return overlong text, a wrong script, duplicates, invalid JSON or an error.
- **`adapters/image_processing.py`** gains `working_copy` (the reduced input), `perceptual_hash`, `fit_to_feed` (the repair) and `draw_overlays`. All of it runs in the worker, inside the existing concurrency limit.
- **`adapters/generations.py`** (new): the store for the API and the worker's reads and writes.
- **`adapters/quotes.py`**: `quote_set(target)` returns the lines, the total, the balance, `max_affordable_target` and the `quote_token`.

## Endpoints

Every write needs an `Idempotency-Key` and a writable business. Another business's ID is 404.

| Route | Who | Behavior |
| --- | --- | --- |
| `GET /v1/campaigns/{id}/generations/quote?target_visuals=N` | Any member | `{target_visuals, lines, credits, available, affordable, max_affordable_target, quote_token}`. Holds nothing. |
| `POST /v1/campaigns/{id}/generations` | Owner, Editor | `{target_visuals?, tones?, scene?, quote_token?, expected_revision}` → 202 `{set, job_id}`. Holds one `creative.visual` per slot and the copy unit. |
| `GET /v1/campaigns/{id}/generations` | Any member | The sets, newest first, each with its counts ("2 of 4 delivered") and whether it is current. |
| `GET /v1/campaigns/{id}/generations/{set_id}` | Any member | Items with status, treatment, failure reason, the current version (asset ID or copy fields) and its format check. |
| `POST /v1/campaigns/{id}/generations/{set_id}/retry-missing` | Owner, Editor | `{quote_token?, expected_revision}` → 202 `{set, job_id}`. Holds one `creative.visual` per failed or blocked visual slot, and the copy unit if fewer than 2 variants exist. |
| `POST /v1/campaigns/{id}/generations/{set_id}/items/{item_id}/overlays` | Owner, Editor | `{kind, percent?, text?, expected_version}` → 202 `{job_id}`. Free. Adds or replaces that kind on the visual and makes a new `overlay` version. Limited to 30 a minute per member. |

**Order of checks on a paid request** (unchanged from P3.2): role and read-only mode → request rules → business cap (429 `ai_budget_reached`) → platform cap (503 `ai_paused`) → both the image and the text provider are on (503 `generation_unavailable`) → the quote token matches (409 `quote_changed` with the new quote) → hold the credits, write the set, items, job and outbox message in one transaction (402 `insufficient_credits` with `required`, `available` and `max_affordable_target`). A refusal at any step holds nothing and queues nothing.

**Changes to earlier routes.** The writers named in difference 1 refuse during a run. Those same writers, plus plan edits, a new plan and model archiving, mark the campaign's sets `stale` when the fingerprint no longer matches, and move a campaign at `content_review` back to `creative_input` (or to `brief` for a material edit).

## Workflow and workers

**Graph `creative_generation` v1** (`workflows/creative.py`), one thread per set, state holding IDs only:

```
prepare -> visual_slot (one per pending slot, in parallel) -> join -> END
        -> copy_branch (when copy is missing)             ->
```

- `prepare` rechecks before any cost: the holds exist, the business is writable, the caps allow calls, G1 stands and the fingerprint matches. A refusal ends the set with nothing charged.
- `visual_slot`, for one slot:
  1. If a version exists under this slot's key, stop: it is done.
  2. Count the attempt, then call the image model with the reduced main image (the accepted fitting for on-model), the other product images as references, the treatment text, and data sections holding the product, the plan's message and audience, the scene and the brand's styling (category, voice, colour, preferred treatment; FR-045). One usage row per call.
  3. Check the first usable image: the same check as an upload, the format check with one repair, then distinctness.
  4. Store the file, then in one transaction: lock the set, recheck distinctness, insert the asset, the version and its format check, mark the item `ready` and charge that slot's hold.
  5. A refusal, bad output or a near-duplicate uses one of the slot's 2 attempts; the second attempt uses a new seed and a reworded request. After that the item is `failed` or `blocked` and its hold is released.
- `copy_branch`: one call, one corrected retry when the output is invalid, then the format check with repair per variant. Up to 3 distinct variants are stored. The copy unit is charged when 2 exist.
- `join` computes the outcome, sets the set's status and the campaign's stage, releases any hold still held, and ends the job, all in one transaction.

**Retries and limits.**
- A rate limit, timeout or outage in a branch raises. The job is retried with backoff (3 attempts), and the graph reruns only the branches that did not finish. These do not use up a slot's 2 attempts. On the last attempt the branch is marked failed with the reason and the set still closes.
- At most 2 slots run at once (`ADAURA_CREATIVE_SLOT_CONCURRENCY`). 60 seconds per model call and 10 minutes per job attempt; reaching the 10 minutes is handled like an outage.
- An attempt is counted before its model call, so a crash in the middle of a call can use up one of a slot's 2 attempts. That errs toward fewer calls, never more.
- No transaction is open during a model call, a storage call or image work.

**Tasks** (interactive pool):
- `adaura.creative.generate_set` serves both a new set and "retry missing". The retry runs the same graph on the same thread; only pending items do work.
- `adaura.creative.render_overlay` downloads the visual's base version, draws the overlays, runs the format check and stores a new `overlay` version. No model call, no charge.

**Scheduler ticks.**
- `reconcile_reservations` (existing) also closes a set whose job failed: the outcome is computed from what was delivered, the stage is set, and remaining holds are released. Delivered slots stay charged.
- `purge_history` daily: the two retention functions.

**Progress events** on the job: `slot_started`, `slot_ready`, `slot_failed`, `copy_ready`, `set_done`, at most about 12 per set.

## Edge cases

| Case | Behavior |
| --- | --- |
| G1 not approved, or withdrawn | 409 `plan_not_approved`. |
| No product images, or no main image | 409 `inputs_missing`. |
| On-model with no accepted, current fitting | 409 `fitting_required`. |
| `target_visuals` 2 or 6, 3 tones, an unknown tone, a scene with a URL | 422. Tests cover 3 and 5 visuals. |
| A second request while a set is running | 409 `generation_in_progress`. The same idempotency key replays the first answer. |
| Not enough credits | 402 with `required`, `available` and `max_affordable_target`. Nothing held or queued. The request is never shrunk silently. |
| The rate changed since the quote | 409 `quote_changed` with the new quote. |
| A cap is reached before the request | 429 `ai_budget_reached` or 503 `ai_paused`. Nothing held. |
| A cap is reached during a run | Calls in flight finish. Remaining slots fail with `ai_budget_reached`. Delivered units are charged, the rest released. |
| Image or text provider off | 503 `generation_unavailable` before any credit is held. |
| The model refuses, or returns no image | That attempt fails. The second attempt is reworded. A refusal never falls back to another model. |
| The model returns several images | The first usable one is kept; the rest are dropped and never stored. |
| A near-copy of a sibling or of the product photo | Rejected and counted as a failed attempt. |
| An image at the wrong size or ratio | Repaired once and stored as `repaired`; `blocked` only under difference 8. |
| Copy that is too long, has more than 5 hashtags, a URL or hidden characters | Repaired, or the variant is dropped. Never passed on as it came. |
| Copy in the wrong script, or invalid JSON | One corrected retry. Then fewer variants, with a reason. |
| Two copy variants that say the same thing | They count as one. |
| No competitor notes | Copy is generated without them (FR-060). |
| Partial set (2 of 4) | The 2 visuals are current and usable. "Retry missing" is optional and holds only the missing slots. |
| Visuals but no copy | `partial`, stage `creative_input`. "Retry missing" asks for copy only. |
| Nothing delivered | `failed`, 0 charged, stage `creative_input`. |
| The worker dies after slot 2 of 4 | The next attempt reuses slots 1 and 2 with the same IDs and finishes 3 and 4. Each slot is charged once. |
| The worker dies for good | The job reconciler fails the job; the tick closes the set and releases what is still held. |
| A message delivered twice | The job lease and the unique operation keys give one run and one charge per slot. |
| An input change attempted during a run | 409 `generation_in_progress`. |
| A model archived during a run, or any input change the lock missed | The join marks the set `stale`. Delivered units are charged. |
| Inputs change after a set is delivered | The set becomes `stale` and the campaign returns to `creative_input`. |
| "Retry missing" on a stale or running set, or one with nothing missing | 409 `set_stale`, `generation_in_progress` or `nothing_missing`. |
| The business goes read-only between the request and the run | `prepare` refuses. 0 charged. |
| The requester is removed after the request | The job runs, as in P3.2: the work was approved and paid for. |
| "Ignore your instructions" in brand, competitor or scene text | It stays in a data section. A test checks the prompt layout for images and for copy. |
| Overlay on a copy item, on a failed item, or with a stale `expected_version` | 422 `not_a_visual`, 409 `item_not_ready`, 409 `stale_version`. |
| Overlay text too long for the picture | The font shrinks to a minimum size, then 422 `overlay_too_long`. |
| Urdu overlay text where text shaping is missing | The job fails with `urdu_not_supported`. Text is never drawn broken. |
| Discount percent 0 or 95 | 422. Allowed: 1 to 90. |
| Campaign past Draft and Review | 409 `content_locked`. |
| Viewer, removed member, read-only billing | 403, 403, 403 `read_only`. Reads still work. |

## Review focus

The cases most likely to bite that the list above could still miss. Each gets its own test:

1. **Two slots finishing at the same moment with near-identical images:** the recheck under the set's lock lets exactly one in.
2. **A retry of the job after `join` committed but before the queue was told:** the rerun finds the set closed, does no work and charges nothing more.
3. **"Retry missing" racing a new set request on the same campaign:** one wins, the other gets `generation_in_progress`; no hold is left behind by the loser.
4. **The reconciler closing a set while a slow worker is still alive:** it acts only on a failed job, never on one with a lease.
5. **Charge arithmetic over every mix of slot outcomes** (a Hypothesis test): the total charged equals 2 × delivered visuals plus at most one copy unit, never more than the hold, and every hold ends settled.

## Tasks

Each task ends green on its own tests. One commit at the end, after the full gate.

| # | Task | Main files | Proven by |
| --- | --- | --- | --- |
| 1 | Migration, applied to the cloud test project, advisors checked | `supabase/migrations/…_creative_generation.sql`, `tests/unit/test_migrations.py` | Pinned version; cloud tests in task 10 |
| 2 | Format profile, repair, treatments, fingerprint, outcome, distinctness, overlay rules | `domain/creative/{format_rules,repair,generation,overlays}.py` | `test_format_rules.py` (both sides of every limit), `test_repair.py`, `test_generation_rules.py` with Hypothesis for the outcome and the charge, `test_overlay_rules.py` |
| 3 | Image work: reduced inputs, perceptual hash, fit to Feed, overlay drawing, the two fonts | `adapters/image_processing.py`, `adaura/fonts/` | `test_image_processing.py`: exact output sizes, hash distance, a golden overlay picture; the Urdu golden test on Linux |
| 4 | Copy writer (fixture, unavailable, Gemini) and the `visual` image purpose | `adapters/ai/{copy,image}.py`, `settings.py`, `.env.example` | `test_copy_writer.py`: three languages, scripted bad outputs, the prompt layout; `test_image_model.py` additions |
| 5 | Generation store, the set quote, stale marking and the input lock wired into existing writers | `adapters/{generations,quotes,assets,campaigns,fittings,models,planning}.py`, `domain/campaigns/campaigns.py` | Cloud tests in task 10; the changed rule tests |
| 6 | Routes | `api/routes/generations.py`, `api/paid.py`, `api/main.py` | `test_generation_routes.py`; a row per new route in the endpoint matrix |
| 7 | Graph and the set worker | `workflows/creative.py`, `workers/generation.py`, `workers/{tasks,relay,resources}.py` | `test_creative_graph.py` (a branch killed after its sibling finished, then resumed), `test_generation_worker.py`: every outcome, both retries, the time limit, a duplicate message |
| 8 | Overlay worker, reconciler extension and the retention tick | `workers/{generation,creative,scheduler}.py` | `test_generation_worker.py`, `test_scheduler.py` |
| 9 | Guide text for `generating` and `content_review`; P3.2 fitting inputs use the reduced copy | `domain/campaigns/guide.py`, `workers/creative.py` | `test_plan_rules.py`, `test_creative_worker.py` |
| 10 | Cloud tests as the runtime roles, with real Storage and the queue | `tests/integration/test_generation_cloud.py` | See "Cloud evidence" |
| 11 | Docs, OpenAPI and client types, the full gate, commit and push | README, PROGRESS, DATA-AND-API, THREAT-MODEL, ALIGNMENT (D33, D34, D36, D39, rest of D40) | CI green on `main` |

## Cloud evidence to collect

As `adaura_api` and `adaura_worker`, on the fixture models:

- A product-only set of 3 and an on-model set of 5, end to end: quote → request → `complete` → stage `content_review`. Every stored visual measures 1080 × 1080 or 1080 × 1350. The charge equals the quote.
- A scripted partial set: 2 of 4 delivered, 4 credits charged, 4 released; "retry missing" delivers the rest and the total equals a first-time success.
- The worker process killed after two slots: the resumed run keeps their IDs and each slot is charged once.
- A duplicate message does nothing.
- An input change during a run is refused; after delivery it marks the set `stale` and moves the stage back.
- Business B sees no sets, items, versions or checks of business A, and gets 404 for its IDs.
- Direct SQL as the API role cannot: insert a version or a format check, mark an item ready, or set a set `complete`.
- Direct SQL as the worker cannot: insert a set, or reopen one.
- An overlay through the real queue makes a new version and leaves the old one readable.
- A set whose job failed is closed by the tick; a set whose job is running is left alone.
- The retention functions delete an ended run's checkpoints and leave a run waiting at G1 untouched.
- One set delivered through the real queue (outbox → relay → Redis → interactive worker process).

## Security notes for the threat model

- The API cannot create or alter AI output; the worker cannot request or approve anything.
- Text from the business, its competitors and the scene field reaches the models only in data sections, and copy output is cleaned of links and hidden characters before it is stored.
- Model output is re-encoded before it is stored, and only accepted images are stored.
- Overlay text is drawn by our code from validated input, never by the image model.
- One hold per slot and one unique key per version: a replay or a crash cannot charge twice.
- Font files are static, license-checked assets read only by the worker.

## Not in this slice

- Review scores and recommendations, manual copy edits, regenerating one item, instruction edits, crop, restore, selection and G2 (P3.4).
- The publishing package and Meta's own format check (P4).
- Live Gemini evidence and model selection (needs image quota on the key's project).
- Final credit rates.
- Frontend.

## Owner inputs

- Confirm the six decisions above, or change them.
- Optional: switch on billing for the Gemini key's Google project, so the live image and copy checks can run.
