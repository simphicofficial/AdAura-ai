# AdAura

AdAura is a campaign workspace for small and medium-sized fashion businesses in Pakistan. It is designed to take a merchant from a product photograph and a campaign idea to a reviewed, scheduled single-image ad on Facebook Feed. AI helps prepare the plan, visuals and copy. The business decides what goes live, when it runs and how much it spends.

**Project status.** The Next.js app in `client/` and the FastAPI service and Taskiq workers in `api/` install and run independently. The app has Clerk sign-in, business selection and a workspace shell whose Campaign desk shows the active business, your role and the team; Owners can change roles there. The API verifies Clerk session tokens, resolves the active business and role, ingests signed Clerk webhooks and serves `/v1/me` and `/v1/members`. The brand-profile API (`GET`/`PUT /v1/brand`, FR-016–020) is applied to the shared test project, unit-tested and verified by the cloud integration tests under the runtime roles. The app has the four-step brand setup (`/onboarding`), the Brand profile editor (`/brand`) and a setup card on the desk; they are typechecked, linted and built but not yet exercised in a browser. The platform core is implemented and tested, but its endpoints have no screens yet. It covers:

- Durable background jobs with leases, retries, dead letters and a leased scheduler.
- Idempotent commands.
- Rate limits.
- Billing read-only mode.
- Credit and slot functions on the sandbox test catalog.
- Invitations and member removal.
- Notifications and a server-sent event stream.
- Security CI: dependency audits, Semgrep, CodeQL, gitleaks, an OWASP ZAP scan (which also fails on any unexpected 5xx) and an endpoint security matrix.

Gemini, Meta and Paddle have no accounts yet. Campaign records are available through the API (P2.1): drafts that take a slot and keep their brand version, list and detail reads, fast-launch suggestions, and edits limited by status. The occasion calendar is available too (P2.2): regional occasions with labeled lunar estimates, business overrides and custom occasions, days remaining on the business's local date, timing advice, hashtags and in-app alerts 14 days ahead. Plan drafting and plan approval (G1) work too (P2.3). A background job drafts the audience, message, dates, phased cadence and budget split, which an Owner or Editor edits, approves or sends back with feedback. Each stored plan costs one credit. Drafts come from a deterministic fixture planner until a Gemini key is configured. Product image uploads work through the API as well (P3.1). The browser sends a JPG or PNG straight to private storage through a single-use link. A background check verifies the bytes, applies the photo's orientation, removes its metadata and stores a clean copy and a preview. A campaign then keeps 1 to 5 checked images with one marked as the main image. The uploaded original is never served. Models and fittings work through the API too (P3.2), for campaigns shown on a model. A business keeps a model library: a model is an uploaded photo, used only after the member confirms a consent statement, or an image generated from a short description. A campaign selects a model, a background job generates a fitting of the main product image on that model, and an Owner or Editor accepts or rejects it. Generating a model or a fitting costs 4 sandbox credits, held before the job is queued and charged only when an image is stored. The price is shown first through a quote route. Every AI call is recorded with its estimated cost, and daily caps per business and for the whole platform stop new calls when reached. Images come from a deterministic fixture model whose output is marked FIXTURE; the Gemini image adapter is written, and a live call is still blocked because the configured key has no image quota (free tier). Creative generation works through the API as well (P3.3). After the plan is approved, an Owner or Editor asks for 3 to 5 visuals (4 by default) and three text variants in one or two tones. The price is quoted first and one hold is taken per visual before anything is queued. A background workflow generates each visual on its own, brings it to the Facebook Feed format (1080 by 1350 or 1080 by 1080) with one repair pass, refuses near-copies, and writes text that fits the Feed limits in the brand's language. Each delivered visual costs 2 sandbox credits and the text is included; a visual that was not delivered costs nothing. A set with fewer visuals than asked is kept as partial and can be reviewed as it is, or its missing slots can be retried at the same price. Discount, limited-offer and call-to-action overlays are drawn by our own code as new versions, free of charge. A worker that stops mid-set continues with only the unfinished slots, and nothing is charged twice; this was checked on the cloud project by killing a real worker process during a model call. In a live check on 7 December 2026 the Gemini text adapter wrote usable ad text in English, Roman Urdu and Urdu on `gemini-3.5-flash`, now the default text model because Google has retired `gemini-2.5-flash` for new keys. Image generation is still unverified, and routine runs use deterministic fixtures for both. Studio edits and content history work through the API too (the first half of P3.4). On one generated item an Owner or Editor can ask for a new visual (2 sandbox credits) or a rewritten text with an optional tone (1), edit a visual by a short instruction (2), crop it, add an overlay, edit a text by hand and restore any earlier version (all four free). Every action makes a new version and nothing is overwritten or deleted. One background job per action does the work: the price is quoted and held before it is queued, at most two model calls are made, and credits are charged only when the new version is stored. An item takes one action at a time, a failed action leaves the item as it was and charges nothing, and a paid new picture is clean, so each item and each answer says which of `overlay` and `crop` it will drop. A member reads one item's history, or the whole campaign's, stale sets included, in pages. This was checked on the cloud project on the fixture models; the picture edit and the text rewrite have not yet run on a live model. Review, selection and content approval (G2) work through the API too (the second half of P3.4), which completes P3. Every version a campaign shows is reviewed by itself against the approved plan and the brand: a score from 1 to 10, a short reason, exactly one recommendation, brand and Facebook Feed findings, and policy flags from a fixed checklist that are always labeled as AdAura's advice and never block. The score is computed by AdAura's code from the reviewer's answer and is never used to approve anything. A member accepts a recommendation (a paid new version is made and reviewed) or rejects it (nothing changes), selects one visual and one text, and an Owner or Editor approves exactly that pair. The approval names a fingerprint of the selected versions, their reviews and the approved plan; the database checks it and withdraws the approval by itself the moment a selected item changes, another version is selected, a set becomes stale or a new plan is made, so no approval can stand over changed content. A campaign then waits at `content_approved` for P4. Reviews are free for the customer, count against the daily AI limits, and a failed review is tried again at the right time by itself (15 minutes after an outage, at the daily reset after a daily limit). **Reviews run on the `batch` pool, so a batch consumer and the scheduler must be running, or no content can be approved.** This was checked on the cloud project with a fixture reviewer: AdAura's reading, scoring and limits are proven, a real model's judgement is not. The P2 screens are built: competitor references, the Campaign desk list and inspector, campaign creation with fast-launch prefill, the brief with plan drafting, the plan review and approval (G1) and the occasion calendar, tested in the browser against a stub API (see the screens table below). The P3 creative screens are not built yet; explore them in the prototype. [Implementation progress](docs/agent/PROGRESS.md), with the work left for later under [Open follow-ups](docs/agent/PROGRESS.md#open-follow-ups)

## Run the application

Start the two apps in separate terminals from the repository root. The `/status` page and API liveness endpoint work without database credentials, Redis or Clerk keys.

**FastAPI** uses Python 3.12 and uv 0.13.11.

```sh
cd api
uv sync --frozen
uv run --frozen uvicorn adaura.api.main:app --reload --reload-dir adaura --loop asyncio:SelectorEventLoop
```

On Windows, if this checkout already has uv under `api/.tools/bin`, use `./.tools/bin/uv.exe` in place of `uv` from inside `api/`.

**Next.js** uses Node.js 24 and pnpm 11.25.0.

```sh
cd client
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` binds to `localhost`, so open the [Next.js app](http://localhost:3000) by that name; a server bound only to `127.0.0.1` makes Next's internal proxy fail with HTTP 500. Signed out, `/` and `/desk` redirect to `/sign-in`. The app calls FastAPI at `http://127.0.0.1:8000` by default (`ADAURA_API_ORIGIN`), and [the status page](http://localhost:3000/status) checks it over HTTP. FastAPI serves [interactive API docs](http://127.0.0.1:8000/docs), [liveness](http://127.0.0.1:8000/health) and [readiness](http://127.0.0.1:8000/ready). Readiness returns HTTP 503 until Supabase Cloud Postgres and Redis are reachable.

### Supabase Cloud and background workers

1. Apply the [ordered migrations](api/supabase/migrations) to a dedicated Supabase Cloud test project with its migration identity. The files use the versions recorded in the project's migration history, and `tests/unit/test_migrations.py` pins that order. They create the `adaura` schema for identity, runtime and billing records with row-level security. The shared test project `AdAura` already has all eighteen applied, and its restricted roles `adaura_api` and `adaura_worker` can log in through the session pooler (`aws-0-us-west-2.pooler.supabase.com`, user `ROLE.xsroxlmxuunbwryzvmur`). For a new project, provision those logins yourself.
2. Copy [the API example](api/.env.example) to `api/.env`. Set `ADAURA_DATABASE_URL` and `ADAURA_WORKER_DATABASE_URL` to the corresponding TLS connection strings. Use the direct or session-pooler endpoint from the project's **Connect** dialog. Add `?sslmode=require`; the settings reject a Supabase URL without an explicit TLS mode. The shared pool waits up to 10 seconds for a connection (5 seconds per connect attempt), because a new pooler connection can take about 2 seconds from a distant client. [Supabase connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres)

   **Connection budget.** The session pooler gives every client connection a real database connection, and the test project's pool size is 26. One stack may hold at most 13, so two stacks (for example a deployment and a developer, or CI) fit together: API 3, interactive consumer 3 plus 1 for checkpoints, publish 2, batch 2, scheduler 2. The sizes are settings (`ADAURA_DATABASE_POOL_SIZE`, `ADAURA_INTERACTIVE_POOL_SIZE`, `ADAURA_CHECKPOINT_POOL_SIZE`, `ADAURA_PUBLISH_POOL_SIZE`, `ADAURA_BATCH_POOL_SIZE`, `ADAURA_SCHEDULER_POOL_SIZE`), and `tests/unit/test_worker_hardening.py` fails if their total passes 13. Only the interactive consumer opens the checkpoint pool.

   **Image storage.** Product image uploads need `ADAURA_SUPABASE_URL` (the project's `https://<ref>.supabase.co` address) and `ADAURA_SUPABASE_SECRET_KEY` in `api/.env`. The secret key bypasses row-level security for the whole project, so it is read only by the storage adapter and is never logged or queued. Without both settings the asset routes answer 503 `storage_unavailable` and everything else keeps working. Files live in the private bucket `adaura-private`, which the migration creates with a 10 MB limit and JPEG/PNG only.
3. Set `ADAURA_REDIS_URL` to a development Redis endpoint. The shared development database is the free Upstash database `adauradev` (us-west-2, TLS, eviction off); use its `rediss://` URL. From `api/`, start a consumer with `uv run --frozen python -m adaura.workers.run interactive`. Use `publish` and `batch` to start the other consumers in their own processes. Start the scheduler with `uv run --frozen python -m adaura.workers.scheduler`. It moves queued work committed in Postgres onto the matching Taskiq pool, requeues or fails stalled jobs every minute, purges expired idempotency keys hourly, sends 14-day occasion alerts hourly and, when storage is configured, removes abandoned uploads every 15 minutes. It also queues missing and due content reviews and ends reviews whose job died, every minute. If Redis cannot be reached when the scheduler starts, it tries again after 1, 2, 4 and 8 seconds before it exits. Background jobs such as competitor retrieval, plan drafting, image checks and content reviews do not run without it. Content reviews run on the `batch` consumer; set `ADAURA_GEMINI_REVIEW_MODEL` to review with another model than the text model. Each consumer process reads the queue under its own name (host, process ID and a random part), so replicas of one pool do not share pending messages. Plan drafts need `ADAURA_AI_PROVIDER=fixture` (deterministic) or `gemini` with `ADAURA_GEMINI_API_KEY`; the interactive consumer keeps LangGraph checkpoints in the worker-only `adaura_checkpoint` schema. A second scheduler waits as a standby and takes over when the first one's Postgres lease expires. Run `uv run --frozen python -m adaura.workers.smoke` to exercise Redis and LangGraph. Add `--persist` to verify a receipt in the configured cloud project.

## Workspace layout

| Path | Responsibility |
| --- | --- |
| [client/](client) | Next.js App Router, feature UI, assets, browser tests and a standalone pnpm lockfile. `src/server/` contains the typed HTTP client and generated TypeScript types. Folders in `src/features/` use the same module names as the API domain. |
| [api/](api) | FastAPI, the shared Python domain and adapters, LangGraph workflows, Taskiq workers, Supabase migrations, tests and a standalone uv lockfile. `adaura/domain/` has one package per architecture module: `identity` (M1 team, roles and Meta connections), `brand` (M2), `planning` (M3 planner and occasion engine), `creative` (M4–M6), `publishing` (M7 Meta saga), `performance` (M8), `campaigns` (M9 campaign core: lifecycle, outbox, jobs and notifications) and `billing` (M10). `identity`, `brand`, `planning` (plans, drafting, occasions and lunar dates), `campaigns` (lifecycle, campaign rules, the guide and job states), `creative` (upload and creative-input rules, generation, the Feed format rules, overlays and studio actions; review and selection are not built) and `billing` hold code. `publishing` and `performance` are empty until their milestones start. |
| [infra/](infra/README.md) | Deployment: Terraform for the Azure for Students MVP, the VM setup (cloud-init, Compose, Redis and the secret, deploy, log and backup scripts) and the owner's one-time scripts. |

## Deployment

For Vercel, select `client` as the **Root Directory** and use the Next.js preset and Node.js 24. Set `ADAURA_API_ORIGIN` to the deployed FastAPI HTTPS origin and `ENABLE_EXPERIMENTAL_COREPACK=1` to use the pinned pnpm version. The client build uses the checked-in API types. [`client/vercel.json`](client/vercel.json) turns off deployments for `dependabot/**` branches, so unreviewed dependency updates never run a build with the project's preview environment variables. Dependabot PRs are still checked by GitHub CI. [Vercel build settings](https://vercel.com/docs/builds/configure-a-build) · [Client environment example](client/.env.example)

For the MVP the backend runs on Azure for Students (D45, which replaced Google Cloud), provisioned in East Asia with Supabase `adaura-mvp` in Singapore; the first release is live and the API answers at `https://ca-adaura-mvp-api.icysea-cd413c33.eastasia.azurecontainerapps.io` (`/health`, `/ready`). Azure Container Apps serves the FastAPI API with managed HTTPS and scales between zero and one replica. The scheduler, the worker pools and the queue Redis run on two free VMs with no public IP. Supabase stays the database and file store. [`api/Dockerfile`](api/Dockerfile) builds one image for every Python process: the default command is the API (`adaura-api`, uvicorn on `PORT`, 8080 by default) and each worker pool runs the same image with `python -m adaura.workers.run interactive|publish|batch`. The image holds no secrets and no tests; every `ADAURA_*` setting comes from the environment (Azure Key Vault when deployed). It installs `libfribidi0`, which Pillow needs to shape right-to-left text for the Urdu overlays planned in P3.3; a unit test checks on Linux that the shaping support is present. Build it with `docker build -t adaura-api api`. The scheduler (outbox relay plus maintenance ticks, one active instance by Postgres lease) runs the same image with `python -m adaura.workers.scheduler`. The container starts the API with `uvicorn adaura.api.main:create_app --factory`. [`api/compose.yaml`](api/compose.yaml) runs the API, the three pools, the scheduler and a local Redis with `docker compose up --build` from `api/`, reading `api/.env`; Postgres is still Supabase Cloud. CI builds the image and checks `/health`. [`infra/azure/`](infra/README.md) holds the Terraform, the VM setup and the owner's scripts. [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) releases one image digest to the API and both VMs after Foundation, Security and CodeQL pass and the owner approves in the GitHub environment `mvp`; it does nothing until the repository variable `AZURE_DEPLOY_ENABLED` is `true`. Nothing is provisioned yet. First setup, releases, rollback, secrets, backups and the free limits are in the [deployment runbook](docs/agent/DEPLOYMENT.md). On a deployed process set `ADAURA_ENVIRONMENT=mvp` (or `production`): it then refuses to start without the settings it needs and names each missing one, and `production` also refuses fixture AI answers. `ADAURA_STREAM_MAX_SECONDS` (default 900, 60 to 3600) limits how long one event stream stays open. The worker pools retry their Redis connection at start after 1, 2, 4 and 8 seconds, as the scheduler does, and the scheduler logs a heartbeat with the lease holder and each pool's waiting, running and consumer counts every minute. Python dependencies come from `uv.lock`. Redis and Supabase Cloud keep their own endpoints.

## Validate the scaffold

| Folder | Command |
| --- | --- |
| `client/` | Run `pnpm api:check`, `pnpm lint`, `pnpm typecheck` and `pnpm build`. |
| `client/` | Start FastAPI and build the client first. Run `pnpm exec playwright install chromium`, then `pnpm test:e2e`. The status and signed-out tests run without Clerk keys. With keys in `client/.env.local`, the identity tests also sign up, sign in, sign out, switch business, check Viewer limits and recover a pending membership against the Clerk development instance; FastAPI must then trust `http://localhost:3107` and `:3109` in `ADAURA_CLERK_AUTHORIZED_PARTIES`. [Fixtures](client/tests/e2e/fixtures/identity.md) |
| `api/` | Run `uv run --frozen ruff check adaura tests` (includes the Ruff security rules), `uv run --frozen mypy adaura` and `uv run --frozen lint-imports` (the domain stays free of adapters and transport). |
| `api/` | Run `uv run --frozen pytest -m 'not integration' --cov=adaura --cov-branch`. This covers unit, Hypothesis property (`tests/property`) and endpoint security matrix (`tests/security`) tests. CI requires 90% domain branch coverage and at least 77% overall. |
| `api/` | Run `docker build -t adaura-api .` and `docker run --rm -p 8080:8080 adaura-api`, then request `http://localhost:8080/health`. |
| `api/` | Run `uv run --frozen pytest -m integration` against the development Redis endpoint. For cloud checks, also configure both test-project database URLs and set `ADAURA_RUN_CLOUD_TESTS=1`; `ADAURA_RUN_SLOW_CLOUD_TESTS=1` also waits out the real five-minute job lease and hold grace period. Tests marked `live` call a real AI provider and are skipped unless `ADAURA_RUN_LIVE_TESTS=1` and the provider key are set: `uv run --frozen pytest -m live tests/integration/test_gemini_copy_live.py`. |

After changing an API route, run `uv run --frozen python -m adaura.api.export_openapi ../client/openapi.json` from `api/`, then `pnpm api:generate` from `client/`. The [CI workflow](.github/workflows/foundation.yml) checks the exported schema and generated types along with the app builds and tests.

## Explore the prototype

Clone the repository to get the prototype and its assets together.

```sh
git clone https://github.com/simphicofficial/AdAura-ai.git
cd AdAura-ai
```

Open [the prototype entry point](Adaura-Design-Prototype/index.html) from your local copy in a desktop browser. It runs without installing dependencies or connecting an ad account.

Start at **Campaign Desk**, open a campaign brief, and follow it through plan approval, model selection, garment fitting, Creative Studio and content review. On the publishing screen, try the simulated failed submission and retry. The demo saves selections in your browser. **Reset demo** in the gallery restores the sample data. For a screen-by-screen walkthrough, open the [prototype review PDF](Adaura-Design-Prototype/Adaura-Premium-Screens.pdf).

<details>
<summary>Preview the Campaign Desk</summary>

![Campaign Desk showing the campaign list and the selected campaign’s details](Adaura-Design-Prototype/screens/04-overview.png)

</details>

### Sign-in with Clerk (API)

The API verifies Clerk session tokens offline and enables sign-in only when both `ADAURA_CLERK_JWT_KEY` (the instance's PEM public key) and `ADAURA_CLERK_ISSUER` (its Frontend API URL) are set in `api/.env`. Without them, identity routes return 503 `identity_unavailable`. Set `ADAURA_CLERK_SECRET_KEY` to let the API look up a membership that has not arrived by webhook yet and to change roles in Clerk. Set `ADAURA_CLERK_WEBHOOK_SECRET` and point a Clerk webhook endpoint at `POST /v1/webhooks/clerk` for `user.*`, `organization.*` and `organizationMembership.*` events. [API example](api/.env.example)

| Endpoint | Who | Result |
| --- | --- | --- |
| `GET /v1/me` | Any member | The user, the business from the token's active organization, the role and its capabilities. |
| `GET /v1/members` | Any member | The active business's team, read through row-level security. |
| `PATCH /v1/members/{membership_id}` | Owner | Changes a role in Clerk with `expected_revision`. Another business's ID returns 404, a stale revision 409 `stale_revision`, and demoting the last Owner 409 `last_owner`. |
| `GET /v1/brand` | Any member | The business's brand profile, `setup_state` (`not_started`, `deferred`, `complete`), the step to resume, `missing_fields`, `revision`, `version` and `can_edit`. A business with nothing saved returns revision 0 with its name prefilled. |
| `PUT /v1/brand` | Owner, Editor | Saves a partial draft (`action: save`), skips setup and records `return_step` (`skip`), or completes it (`finish`). Send `expected_revision`. Viewer 403 `forbidden`, stale revision 409 `stale_revision` with `current_revision`, `finish` with missing required fields 422 `incomplete`, malformed input 422 `invalid_input`. Each content change appends a row to `brand_versions`. A complete profile cannot lose a required field. |
| `GET /v1/brand/references` | Any member | Up to three competitor websites with `status` (`pending`, `ready`, `failed`), a plain-language failure reason, the retrieval job ID and a text excerpt. |
| `PUT /v1/brand/references` | Owner, Editor | Replaces the set with 0–3 public URLs and queues one background retrieval per new URL. A fourth URL returns 422 `invalid_input`; a private, local or malformed address returns 422 `invalid_url` keyed `urls.<i>`. |
| `POST /v1/brand/references/{id}/retry` | Owner, Editor | Queues a failed retrieval again. Any other status returns 409 `not_retryable`. |
| `POST /v1/campaigns` | Owner, Editor | Creates a Draft from the complete brand and takes a campaign slot. It needs an `Idempotency-Key`. An incomplete brand returns 409 `brand_incomplete`, and no free slot 409 `no_capacity`. |
| `GET /v1/campaigns` | Any member | The business's campaigns, newest change first. Filter by `status`, and page with `cursor` and `limit` (up to 100). |
| `GET /v1/campaigns/prefill` | Owner, Editor | Fast-launch suggestions from the brand and the latest campaign, with the source of each value. Nothing is saved. |
| `GET /v1/campaigns/{id}` | Any member | Detail with the brand version it was created from, the status history, `editable_fields`, `can_edit` and `guide` (each stage, what it needs and the next action). |
| `PATCH /v1/campaigns/{id}` | Owner, Editor | Edits the fields the status allows and needs `expected_revision`. A stale revision returns 409 `stale_revision`, and a field the status locks returns 409 `not_editable`. Changing the objective, product or presentation while a plan is drafted returns 409 `plan_in_progress`; after drafting it sends the campaign back to the brief and withdraws the plan approval. |
| `POST /v1/campaigns/{id}/plans` | Owner, Editor | Asks for a plan draft (202 with `job_id`), optionally around an occasion, a start date or a budget. Holds one credit, charged when the plan is stored. It needs an `Idempotency-Key`. A draft in progress returns 409 `plan_in_progress`. |
| `GET /v1/campaigns/{id}/plans`; `GET …/plans/{version}` | Any member | Plan versions with the decisions on them; one version in full with its `fingerprint`. |
| `PATCH /v1/campaigns/{id}/plans/{version}` | Owner, Editor | Edits the latest plan during review into a new version. An older version returns 409 `stale_version`; a rule break 422 `invalid_plan` with `field_errors`. |
| `POST /v1/campaigns/{id}/decisions` | Owner, Editor | G1: approve or reject the exact `target_version` and `fingerprint`, with optional feedback. It needs an `Idempotency-Key`. A rejection holds a credit and drafts again. A stale target returns 409 `stale_version`. |
| `POST /v1/assets/upload-intents` | Owner, Editor | Starts a product image upload from `{content_type, byte_size}` (JPG or PNG, up to 10 MB). Returns the asset and a single-use `upload` target (`PUT` with the given headers) that lasts 10 minutes. It needs an `Idempotency-Key` header. A wrong type or size returns 422 with `field_errors`. |
| `POST /v1/assets/{id}/complete` | Owner, Editor | Says the file was sent and queues the check (202 with `job_id`). It needs an `Idempotency-Key` header. A late or repeated call returns 409 `upload_expired` or `upload_used`. |
| `GET /v1/assets`; `GET /v1/assets/{id}` | Any member | Uploads, newest first, with `status` (`pending`, `ready` or `rejected`), the checked size and, for a rejection, `rejection_reason` and a plain message. |
| `GET /v1/assets/{id}/view?rendition=preview\|clean` | Any member | A link to the checked image that works for 5 minutes. An image that is not ready returns 409 `asset_not_ready`. The uploaded original has no link. |
| `GET`, `PUT /v1/campaigns/{id}/creative-input` | Any member; Owner, Editor to save | The campaign's 1 to 5 product images in order and its main image. `PUT` takes `{asset_ids, primary_asset_id, expected_revision}` (0 for the first save) and replaces the list. A stale revision returns 409 `stale_revision`; a campaign past Draft and Review returns 409 `content_locked`. |
| `GET /v1/models/consent` | Any member | The consent statement and its version, shown before a photo of a person is used. |
| `POST /v1/models/upload` | Owner, Editor | Makes a model from a checked model photo: `{asset_id, display_name, consent: {statement_version, confirmed}}`. Upload the photo first with `kind: "model_photo"` on `POST /v1/assets/upload-intents`. Without the current consent it returns 422 `consent_required`. It needs an `Idempotency-Key` header. |
| `POST /v1/models/generate` | Owner, Editor | Generates a model from `{display_name, appearance?, pose, direction, rate_version?}` (202 with the model and `job_id`). Costs 4 sandbox credits when an image is stored. It needs an `Idempotency-Key` header. |
| `GET /v1/models`; `GET /v1/models/{id}` | Any member | The model library, newest first. Archived models are left out unless `include_archived=true`. |
| `POST /v1/models/{id}/archive` | Owner, Editor | Archives a model for good. Campaigns still being edited lose the fittings made with it. Its files are deleted 30 days later. |
| `PUT /v1/campaigns/{id}/model` | Owner, Editor | Selects or clears the campaign's model with `{model_id, expected_revision}`. A product-only campaign returns 409 `not_on_model`. |
| `POST /v1/campaigns/{id}/fittings` | Owner, Editor | Generates a fitting of the main product image on the selected model (202 with the fitting and `job_id`). Costs 4 sandbox credits when an image is stored. One fitting can be in progress per campaign. It needs an `Idempotency-Key` header. |
| `GET /v1/campaigns/{id}/fittings` | Any member | The selected model, the main image, the fittings and `readiness`, which says what is still missing before content can be generated. |
| `POST /v1/campaigns/{id}/fittings/{fitting_id}/decision` | Owner, Editor | Accepts or rejects a generated fitting with `{decision, expected_revision}`. A fitting whose model or main image changed returns 409 `fitting_stale`. It needs an `Idempotency-Key` header. |
| `GET /v1/billing/quote?operation=` | Any member | The price of `model.generate` or `fitting.generate` now, the `rate_version` to send with the request, and whether the available credits cover it. |
| `GET /v1/business` | Any member | The business's region (`PK`, `IN`, `BD`), timezone and local date. Unsaved businesses use Pakistan and `Asia/Karachi` with revision 0. |
| `PATCH /v1/business` | Owner | Changes the region or timezone with `expected_revision` (0 while the defaults are in use). An unknown timezone returns 422 `invalid_timezone`. |
| `GET /v1/occasions` | Any member | Occurrences for a window of up to 400 days (`from`, `to`; 90 days from today by default), in the business's region or `region`. Each has its date and source (`fixed`, `estimate`, `maintained`, `override`, `custom`, `season`), the original estimate, days remaining, timing advice and hashtags. |
| `POST /v1/occasions` | Owner, Editor | Adds a custom occasion (a date or a range of up to 120 days). It needs an `Idempotency-Key`. |
| `DELETE /v1/occasions/{id}` | Owner, Editor | Removes a custom occasion. A catalog occasion or another business's ID returns 404. |
| `PUT`, `DELETE /v1/occasions/{id}/override` | Owner, Editor | Sets or clears this business's planning date for one lunar or listed occurrence, at most 3 days from the estimate, which is kept. A fixed date returns 409 `not_adjustable`. |
| `GET /v1/jobs/{id}` | Any member | Status, attempt and a plain-language message for a background job of the active business. |
| `DELETE /v1/members/{membership_id}?expected_revision=n` | Owner | Removes a member in Clerk, then mirrors the removal. The last Owner cannot be removed (409 `last_owner`). |
| `GET`, `POST /v1/invitations`; `DELETE /v1/invitations/{id}` | Owner | Lists, sends and revokes Clerk invitations. `POST` needs an `Idempotency-Key` header. A repeat replays the first answer. |
| `GET /v1/workspace` | Any member | Business, role, capabilities, plan and usage, unread notifications and the latest event ID. |
| `GET /v1/billing/usage` | Any member | Plan, write mode, slots in use and monthly and top-up credits. Values are from the labeled sandbox catalog. |
| `GET /v1/notifications`; `PATCH /v1/notifications/{id}` | Recipient | Your own notices about finished background work. Mark one read with `{"read": true}`. |
| `GET /v1/events` | Any member | Server-sent progress events for the active business. Replays from `Last-Event-ID` and sends `reset` past the end. Each user may have up to 5 streams, and a stream closes after 15 minutes so the client can reconnect. |

Every route checks the session, the rate limit (429 `rate_limited`), the role (403 `forbidden`) and, for writes, billing read-only mode (403 `read_only`) before it reads data. Responses carry `X-Request-ID`, `no-store` caching and hardening headers. Logs are JSON lines with credentials, signed URLs and emails redacted. Set `ADAURA_TELEMETRY=console` to print OpenTelemetry spans locally. The [threat model](docs/agent/THREAT-MODEL.md) lists each control and the test that proves it.

Validation failures return `field_errors` keyed by field in the usual `{code, message, request_id}` envelope. Brand migration `20261204182917_brand_foundation.sql` creates `brand_profiles` and `brand_versions`; it is applied to the `AdAura` Supabase Cloud test project. `test_brand_cloud.py` passes against it. Reference migration `20261204211332_brand_references.sql` creates `reference_sites` and append-only `reference_documents`. It and `20261204213743_reference_sites_updated_at.sql` are applied to the `AdAura` cloud project, and `test_references_cloud.py` passes against it, including the relay → batch worker path through Upstash Redis.

Retrieval runs on the `batch` pool. The worker fetches only public addresses (every DNS answer and redirect is re-checked), honours robots.txt, and stops at 10 seconds, 2 MiB or three redirects. A site that cannot be read is marked failed and is left out of brand context; campaigns continue without it (FR-023). Workers read the brand version and ready competitor text through `PostgresBrandContextReader`. Decision record: [D16](docs/agent/ALIGNMENT.md).

Clerk roles must be `org:owner`, `org:editor` and `org:viewer`. Any other role, including Clerk's default `org:admin`, is refused with 403 `role_unmapped` (decision D13). The development instance is configured this way: its default role set holds only these three roles, the creator role is `org:owner` and the default role is `org:viewer`. For Next.js, put `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` in the git-ignored `client/.env.local`. [Client example](client/.env.example)

### Sign-in screens (Next.js)

| Route | Behavior |
| --- | --- |
| `/sign-in`, `/sign-up` | Clerk's sign-in and sign-up forms in the AdAura split layout: an editorial panel states what the workspace does, and the form sits on the canvas with AdAura's own heading. Sign-up shows a three-step setup tracker (account, business, brand profile). Both go to `/desk` afterwards. |
| `/select-business` | Step 2 of setup: Clerk's organization-selection task, beside a panel explaining that each business has its own team and what Owner, Editor and Viewer can do. A signed-in user with no active business lands here. The brand-profile step (FR-016–018) is shown as next but is built in P2. |
| `/onboarding` | Four-step brand setup outside the workspace shell (brand essentials, audience, creative direction, budget). **Continue** and **Back** save the step; **Skip for now** saves the draft and records the step to resume; **Finish setup** needs every required field and otherwise returns to the first step with a gap. A Viewer is sent back to the desk and a completed profile to `/brand`. The last step also takes up to three optional competitor websites (FR-021–023). |
| `/brand` | The stored brand profile on one page with a snapshot panel and a version number. Owners and Editors save with a confirmation; a Viewer sees the fields disabled. A stale save shows a Reload link. The **Competitor references** panel lists up to three websites with Reading, Ready or Could not read, offers **Try again** on a failure and says planning can go ahead without them. |
| `/desk` | Workspace shell with the business switcher, user menu and navigation drawer (a Menu button at 700 px and below). Shows the business, role badge, capabilities and team. An Owner changes a role with **Save role**; the API enforces the Owner check, revision and last-Owner rule. A membership still syncing shows **Finishing setup for this business** with Retry. If the API rejects a valid Clerk session (for example, an untrusted origin), the desk says so instead of redirecting. **Campaigns at a glance** lists campaigns with search and the All, Needs review and Drafts tabs; choosing one opens an inspector with its stage and next step. An **Upcoming occasion** card shows the first occasion within 14 days. Performance figures arrive with P5 (D46). |
| `/campaigns/new` | Creates a draft campaign (name, objective, product or collection, presentation). Fields are prefilled from the last campaign or the brand profile and labelled with their source (FR-032). Arriving from the calendar carries the occasion. An incomplete brand profile or a Viewer sees why creation is unavailable. |
| `/campaigns/{id}` | The campaign brief: the guided steps (FR-031), editable details, and the planner panel. **Draft the plan** starts a background job that the page polls; the proposal is then editable (audience, message, tone, dates, budget, phases, hashtags). A material change after review withdraws the plan approval and says so. |
| `/campaigns/{id}/plan` | The full plan for review: audience and placement (Facebook Feed, single image), timing and narrative, and the budget by phase, with the brand version and plan history. An Owner or Editor approves it (G1) or asks for changes; a plan changed elsewhere shows **Load the latest plan**. `?version=` shows an earlier version. |
| `/occasions` | The occasion calendar: a month grid, **Looking ahead** with days remaining and reminder notes, and a timing plan for the chosen occasion with **Plan this campaign**. Owners and Editors add custom occasions and adjust estimated lunar dates by up to 3 days; an Owner sets the business region and timezone. |

Without both Clerk keys the app still runs (CI does this): `/status` works, and the sign-in screens say **Sign-in is not configured**. `src/proxy.ts` only attaches the Clerk session. The workspace layout, the desk page and the role-change server action each check the session and active business themselves.

## Product capabilities

The first release is specified around the following workflow.

| Area | What a merchant or team can do in the planned release |
| --- | --- |
| Team and brand | Work in a business-specific workspace with Owner, Editor and Viewer roles. Save the brand's audience, language, visual style and budget. Each campaign keeps the brand context it started with. |
| Campaign planning | Build a guided brief or prefill one from past work. Use a regional occasion calendar to plan around events such as Eid, then review the proposed audience, dates, placements and budget. |
| Creative Studio | Choose a product-only composition or show the garment on an uploaded or AI-generated model. Model-led ads require an accepted fitting. Generate 3–5 visual options and at least two copy variants, then edit, compare and restore versions. |
| Review and publishing | Review each item's quality score, explanation and suggested improvement. Preview the ad as it will appear in Facebook Feed and authorize the exact account, creative, schedule and spend before submission through Meta. |
| Reporting and optimization | Inspect spend, reach, clicks and performance changes. Review evidence before replacing a live ad or moving budget. An estimated return-on-ad-spend scenario combines merchant-entered sales assumptions with reported ad spend. |
| Billing and usage | Manage subscription allowances, generation credits, campaign slots and connected account limits. The first release targets Paddle sandbox checkout and billing. |

## Target architecture

| Layer | Technology and responsibility |
| --- | --- |
| Web application | Next.js and TypeScript for the merchant interface. Server actions delegate business operations to FastAPI. |
| API and identity | FastAPI handles commands, authorization and progress streams. Clerk Organizations manages sign-in and memberships. AdAura keeps its own user, business and role records in Supabase. |
| Data and media | Supabase Postgres stores campaign versions, approvals, credit balances and publishing history. Private Storage holds product and campaign images. pgvector supports retrieval of relevant brand context. |
| AI and background work | LangGraph coordinates generation, review and human approval. Taskiq workers process jobs through Redis (taskiq 0.13, taskiq-redis 1.2.4 and redis-py 8, upgraded together). Gemini text and image models provide copy and visual generation. |
| Hosting | Next.js on Vercel. For the MVP, FastAPI on Azure Container Apps, and the Taskiq worker pools, the scheduler and the queue Redis on two Azure VMs (Azure for Students, D45). Supabase Cloud for Postgres and files. |
| External services | One Meta Marketing API integration publishes to Facebook Feed and retrieves reporting data. Paddle handles subscription and credit purchases in its sandbox. |

## Documentation

| To understand… | Read |
| --- | --- |
| Product scope, roles and acceptance criteria | [Product requirements](docs/agent/PRD.md) |
| How the source documents and prototype were reconciled | [Source alignment and decisions](docs/agent/ALIGNMENT.md) and [requirements traceability](docs/agent/REQUIREMENTS-TRACEABILITY.md) |
| Build sequence, deployment and verification | [Technical implementation plan](docs/agent/TECHNICAL-PLAN.md) |
| Deploying the backend: first setup, releases, rollback, secrets, backups and the free limits | [Deployment runbook](docs/agent/DEPLOYMENT.md), with the approved [Azure plan](docs/agent/deploy/AZURE-STUDENT-PLAN.md) and the saved [Google Cloud alternative](docs/agent/deploy/GCP-FREE-TIER-PLAN.md) |
| Data ownership, endpoints and state transitions | [Data and API contract](docs/agent/DATA-AND-API.md) |
| Product colors, typography, layouts and component states | [Design theme](design.md) |
| Screen behavior, approvals and failure recovery | [UI contract](docs/agent/UI-CONTRACT.md) and [agent workflow](docs/agent/AGENT-WORKFLOW.md) |
| Current milestone and evidence of completed work | [Progress tracker](docs/agent/PROGRESS.md) |
| Trust boundaries, threats and the tests that prove each control | [Threat model](docs/agent/THREAT-MODEL.md) |
| Task-by-task plan for the identity and tenancy slice (P1a, implemented) | [P1a implementation plan](docs/superpowers/plans/2026-12-04-p1a-identity-and-tenancy.md) |
| Full plan for P3 (approved 7 December 2026): product images, model and fitting, creative generation, studio, review and G2, with the credit rules, the risks and the owner's decisions | [P3 plan](docs/superpowers/plans/2026-12-06-p3-creative.md) |
| Detail for the first P3 slice, product images and creative inputs (P3.1, implemented on 7 December 2026) | [P3.1 plan](docs/superpowers/plans/2026-12-05-p3-1-product-images.md) |
| Detail for the second P3 slice, model and fitting (P3.2, implemented on 7 December 2026) | [P3.2 plan](docs/superpowers/plans/2026-12-07-p3-2-model-and-fitting.md) |
| Detail for the third P3 slice, creative generation (P3.3, implemented on 7 December 2026) | [P3.3 plan](docs/superpowers/plans/2026-12-07-p3-3-creative-generation.md) |
| Detail for the last P3 slice, studio edits, review, selection and G2 (P3.4, approved on 8 December 2026 and implemented in two pushes), with its risks, edge cases and the owner's answers | [P3.4 plan](docs/superpowers/plans/2026-12-07-p3-4-studio-review-g2.md) |
| Backend roadmap for every milestone, P1b to P7 (P1b and P2 done) | [Backend roadmap](docs/superpowers/plans/2026-12-05-backend-roadmap.md) |

## Contributing

Start with the [repository guide](AGENTS.md) and the current milestone in the progress tracker. Include a corresponding update to this README with every project change so the overview, setup instructions and development status stay accurate.
