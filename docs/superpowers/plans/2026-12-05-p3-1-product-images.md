# P3.1 plan: product images and creative inputs

**Status:** proposed on 5 December 2026, awaiting the owner's approval to start. **Milestone:** P3 · Model, product, creative and review. **Requirements:** FR-040, groundwork for D2 and FR-094. **Decision to record:** D32.

## Where P3.1 sits in P3

P3 (FR-040–077, FR-094) is split into four slices. Each one gets its own plan and approval.

| Slice | Scope |
| --- | --- |
| **P3.1 Product images and creative inputs** (this plan) | Private storage, single-use uploads, background checks of each image, short-lived view links, and each campaign's product images. |
| P3.2 Model and fitting (FR-042, D2) | An uploaded model photo with recorded consent, or a generated model (`model.generate` credit). A generated fitting (`fitting.generate` credit) must be accepted before on-model generation. The image adapter has a fixture version (deterministic, watermarked) and a Gemini version that stays unverified. |
| P3.3 Creative generation (FR-041, FR-043–061) | The workflow continues from the approved plan. 3–5 images and at least 2 copy variants run in parallel. Facebook Feed format checks (D33, a fixture until Meta confirms) get one automatic repair. A restart reuses finished work and charges once (D34). |
| P3.4 Studio, review and G2 (FR-048/049, FR-062–077, FR-094) | Versions with edit, regenerate and restore. Selections and reviews (a score from 1 to 10, an explanation, exactly one recommendation, an advisory policy note). The rules for which changes reset earlier work. G2 approves the exact selected versions. |

## Contract and provider facts

- **What DATA-AND-API asks for:** JPG/PNG input, 10 MB per file by default, byte and pixel limits, the original kept apart from processed copies, and private metadata removed from published files. View links are short-lived and issued only after authorization.
- **Supabase upload links** always last 2 hours. The 10-minute, single-use rule is therefore kept in our database.
- **The Supabase secret key** (`sb_secret_…`) bypasses row-level security for the whole project. It is sent only in the `apikey` header, never as a bearer token. Only the storage adapter uses it.

## Storage (D32)

- **Bucket:** one private bucket, `adaura-private`, created by migration with a 10 MB limit and JPEG/PNG only. There are no `storage.objects` policies, so only our server can reach it.
- **File layout:** `b/{business}/a/{asset}/{original|clean|preview}.{ext}`. Each upload intent gets a new path and overwriting stays off, so a second upload to the same intent fails.
- **`original`:** kept but never served or used for generation, because it may contain EXIF and GPS data.
- **`clean`:** re-encoded with EXIF, GPS and XMP removed after the orientation is applied. It is the input to generation.
- **`preview`:** a JPEG up to 1024 px.
- **View links** last 300 seconds.

## Migration `creative_assets`

- **`upload_intents`:** business, asset, declared type and size, `expires_at` 10 minutes ahead, `used_at` (use once), creator. Under RLS.
- **`assets`:**
  - The kind: `product` now; `model_photo` with consent arrives in P3.2.
  - The status: `pending`, then `ready` or `rejected`, with a rejection reason.
  - The key of each copy, the real type, the size, width and height, the sha256 hash, the validator version and the check job.
  - The API creates only pending rows. Only the worker sets the outcome and the file facts, which column grants and a trigger enforce.
- **`campaign_creative_inputs`:** 1–5 product images in order, one primary image, `revision` and who updated it. A trigger requires every image to be ready and in the same business.

## Validation (worker task `assets.validate_upload`, interactive pool)

1. Download the file with a hard cap of 10 MB plus one byte.
2. Decide the type from the first bytes (JPEG `FFD8FF`, PNG `89504E47`), never from the declared type.
3. Read the dimensions from the header before decoding: at least 600 px on the shortest side, at most 10,000 px on any side and 40 MP in total. Pillow's decompression-bomb limit is also set. Then decode the whole file and check it.
4. Write `clean` and `preview`, and record the hash.

A rejection records a plain reason and deletes the original. The reasons are `unsupported_type`, `too_large`, `too_small`, `too_many_pixels`, `corrupt` and `missing_upload`. Network errors are retried; a bad file fails at once. A scheduler tick removes intents and files left pending for more than 24 hours.

## Endpoints

| Route | Who | Behavior |
| --- | --- | --- |
| `POST /v1/assets/upload-intents` | Owner, Editor (writable, idempotent) | `{kind, content_type, byte_size}` → 201 `{asset_id, upload_url, token, expires_at, max_bytes}`. A wrong type or more than 10 MB is 422. |
| `POST /v1/assets/{id}/complete` | Owner, Editor (writable, idempotent) | 202 with `job_id`. An expired or used intent is 409. |
| `GET /v1/assets`, `GET /v1/assets/{id}` | Any member | Status, size, dimensions, hash and rejection reason. |
| `GET /v1/assets/{id}/view?rendition=preview\|clean` | Any member | `{url, expires_at}` for a ready asset. Another business's asset is 404. |
| `GET`, `PUT /v1/campaigns/{id}/creative-input` | Read: any member. Write: Owner, Editor with `expected_revision` | Can be set from the brief stage, because the brief screen collects images. A stage after content approval is 409. The guide's next step becomes "Generate creatives". |

## Code

- `domain/creative/assets.py`: pure rules for types, limits, copies and reasons.
- `adapters/storage.py`: the `ObjectStore` protocol and `SupabaseStorage` (httpx with timeouts). An in-memory fake lives in `tests/fakes`.
- `adapters/image_processing.py`: the Pillow checks and re-encoding.
- `adapters/assets.py`, `api/routes/assets.py`, `workers/assets.py`, a relay route and a scheduler tick.
- New dependency: Pillow, checked with pip-audit.
- New settings: `ADAURA_SUPABASE_URL` and `ADAURA_SUPABASE_SECRET_KEY` (a secret). Without them the asset routes answer 503.

## Tests

- **Unit:**
  - Domain rules, with a Hypothesis test of the size limits.
  - Image processing on generated files: EXIF and GPS removed, a decompression bomb, a truncated file, a wrong type behind a `.png` name, and a file that is too small.
  - Routes on the fake store, and the worker's outcomes.
- **Endpoint matrix:** a row for every new route.
- **Cloud, as the runtime roles:**
  - A real PNG uploaded through the signed link and checked by the worker.
  - The view link works, and business B gets 404.
  - A second upload to the same path is refused, and an expired intent is 409.
  - The API role cannot mark an asset ready.
  - A creative input naming another business's asset is refused.

## Documentation at handoff

README, DATA-AND-API, THREAT-MODEL, ALIGNMENT D32, PROGRESS and `.env.example`. The threat model adds the secret key's reach, the rule that originals are never served, and image parsing as an attack surface.

## Owner input

- **For the storage cloud checks:** create a dedicated, named secret key in **Supabase → Settings → API Keys** (for example `adaura-storage`). Then add these to `api/.env` yourself:
  - `ADAURA_SUPABASE_URL=https://xsroxlmxuunbwryzvmur.supabase.co`
  - `ADAURA_SUPABASE_SECRET_KEY=…`
- **Until then:** everything else can be built and verified.
- **Defaults to confirm:** JPG/PNG, 10 MB, at least 600 px on the shortest side, at most 40 MP, and 1–5 product images per campaign.
