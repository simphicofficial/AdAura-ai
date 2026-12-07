# Source alignment and decisions

The November 2026 functional specification is the acceptance baseline for the first release. This register records how to implement it alongside the system diagrams and the design handoff. **Source baseline** means a supplied artifact or the project owner's brief supports the decision. **Working decision** means the team can implement and test the stated design, but should keep it changeable. **Open** identifies a decision whose alternatives affect product behavior.

## Evidence and precedence

| Source | What it establishes | How to use it |
| --- | --- | --- |
| Project owner's brief, 30 November 2026 | Next.js web and thin server actions, FastAPI main backend, LangGraph, Supabase database, Clerk Organizations and locally persisted users | Takes precedence over older technology proposals. Record subsequent owner decisions here with date and affected FRs. |
| [FRS v2.3, November 2026](../AdAura_FRS_v2_3_Final%28withRevision%29.docx) | §§1–3 define the release boundary and removal history. §§4.1–4.15 contain FR-001 through FR-140 | Use current section 4 IDs in code changes, tickets and evidence. Earlier revision-table IDs are historical even where the numeric label occurs again. |
| [FYP scope v1.0 with revisions](../AdAura_fyp_scope_document-final_with_revision_history.docx) | Eight objectives, ten modules, module-local FE numbers, ten limitations, draft work allocation, WBS, Gantt and embedded mockups | Cite features as module + FE. Use business intent, constraints and traceable academic context. More specific approved FRS revisions settle feature conflicts. |
| [Architecture v3](../AdAura%20architecture.html) | Process topology, FastAPI request lanes, queues, tenancy, storage, billing and publish/recovery boundaries | Read the embedded Mermaid source if the host-specific renderer is unavailable. Its S-01 to S-41 label supplies no 41-screen catalog. |
| [Agent workflow v2](../adaura_agent_workflow.html) | Parts A and B describe creative preparation and post-launch improvement, including gates G1–G5 | Use the graph definitions, edge labels and failure paths. The runtime can depend on remote assets. The render-independent [workflow contract](AGENT-WORKFLOW.md) translates the flow into worker behavior. |
| [Current prototype](../../Adaura-Design-Prototype/index.html), [README](../../Adaura-Design-Prototype/README.md), [design history](../../Adaura-Design-Prototype/docs/requirements-and-design.md) and [screen review](../../Adaura-Design-Prototype/Adaura-Premium-Screens.pdf) | Final interactive states, Campaign Desk design, treatment options, field examples, test fixtures and validation vocabulary | Implement the current route behavior and selected design where consistent with the FRS. Use the [UI contract](UI-CONTRACT.md) for route coverage and deltas. Static captures, design studies and archived QA each describe a particular revision. |

The supplied functional document is titled **Functional Requirements Specification**. A separately titled Software Requirements Specification was not found. No supplied source defines numeric availability, latency, recovery or throughput guarantees. The plans mark proposed acceptance tests and operating defaults separately from approved requirements.

The scope Word package has ZIP checksum mismatches on seven embedded PNGs (the Gantt and six historical wireframes). Their image data was decoded and visually reviewed alongside the intact document text and tables. A strict ZIP reader may report an error when extracting those media entries.

## Reconciled differences

| Topic | Evidence and implementation decision |
| --- | --- |
| Backend, hosting and vectors | Scope lists Nest.js plus FastAPI, EC2, and pgvector/Pinecone alternatives. Owner specifies Next.js on Vercel and a separate FastAPI service with continuously running workers. Google Cloud hosts the Python processes (D10). Use Supabase Storage and pgvector. Clerk owns sessions. Redis carries Taskiq jobs, wakeups and short-lived operational data. |
| Queue name | “Task ID” in the brief corresponds to **Taskiq** in the architecture scheduler. A job ID identifies an individual execution. Taskiq + Redis, LangGraph and Postgres have separate responsibilities. The owner confirmed Taskiq + Redis as final on 4 December 2026 (D11). |
| Integration and placement | FRS §§1–2 / FR-007 narrow broad platform language to Meta (Facebook). On 30 November the owner briefly extended the release to Instagram Feed. On 4 December 2026 the owner withdrew that amendment: Phase 1 publishes to **Facebook Feed only, through one Meta integration**. Facebook Feed is the single allowed placement across planning, preview, targeting, publishing and reporting (D1). |
| Numbering and removed features | The prototype cites an earlier 135-item inventory with FR-104 absent. The final numbering is consecutive, FR-104 is CPC, and current FR-040 is product image upload. Omit the retired occasion-fit score, separate campaign duplication, concurrent copy experiments and second review-stage media plan/schedule/budget. Keep fast-launch prefills, occasion timing/hashtags, one quality score per item, general hashtags and supported-format headlines. |
| Model and fitting | FR-042 calls for model presentation where applicable. The current prototype records an earlier explicit clarification adding own-model or generated-model choice, followed by separate product fitting. Retain both screens, distinct inputs and explicit fit selection for model-led creative. Product-only creative follows D2. |
| Roles | Architecture names Owner, Editor and Viewer. The prototype uses Admin, Editor and Analyst in places. Use the architecture names across UI, API, jobs and Clerk mapping. The precise grants in the [PRD](PRD.md) are a working policy. |
| Brand profile and creative samples | Onboarding can be saved incomplete. Before saving the first campaign draft, collect all FR-017 inputs, including preferences and approximate budget. The campaign-start form can be opened sooner. Draft creation snapshots the complete brand and consumes the slot atomically. FR-047 requires 3–5 generated visual variants. A UI crop of an existing image does not count as a separate generated variant. |
| Review, calendar and publishing | G1 approves strategy, G2 approves reviewed content and G3 authorizes the precise publish package. G4 and G5 concern subsequent changes to a running campaign. A recommendation to change content, a format pass, and a positive advisory score each have a different meaning from human authorization and from Meta approval. The planner owns the timeline and budget. |
| Reporting and optimization | FRS requires periodic pull and retrieval timestamps, with missing data displayed as unavailable. FR-117 allows redistribution between comparable active campaigns or connected Meta accounts on the same platform. A second platform is unnecessary. FR-108 requires a weekly in-app summary including weeks with issues, although Part B draws it only on the no-issue branch. |
| Commercial terms | Paddle sandbox checkout, confirmation, monthly credits, non-expiring top-ups spent after monthly credits, slots, account limits, read-only renewal failure and portal are requirements. Prototype prices, quotas and free fitting examples are fixtures. A click returning from checkout does not grant entitlements. |
| Academic artifacts | The scope includes a historical schedule, six embedded wireframes and a work breakdown. Several mockups show older multi-network functionality. WBS durations and Gantt dates are planning evidence only. |

## Research-backed release decisions

On 30 November 2026 the owner selected conditional fitting and delegated the return-estimation choice. On 4 December 2026 the owner limited placement to Facebook Feed. The following decisions govern this implementation plan. The external sources explain feasibility, product presentation and measurement.

| Key | Implementation decision and rationale | Impact |
| --- | --- | --- |
| D1 · Placement · Owner decision, revised 4 December 2026 | Launch single-image ads on Facebook Feed only, through one Meta connection. The 30 November Instagram Feed amendment is withdrawn, so Instagram identities, previews, renditions and breakdowns are out of scope. Validate the selected Facebook Page, preview and validate the Facebook Feed placement, restrict the submitted payload to Facebook Feed and check the effective placement. If the Page or placement is ineligible, block submission and show the recovery action. | FR-007, 026, 046, 066–068, 081, 091, 096. [Meta placement reference](https://developers.facebook.com/docs/marketing-api/reference/ad-campaign-placement/), [Meta creative identities](https://developers.facebook.com/docs/marketing-api/reference/ad-creative-object-story-spec/) |
| D2 · Fitting applicability | Let the merchant choose **On a model** or **Product only** in the brief. On a model requires selection of the uploaded/generated person, a separate product reference and acceptance of the fitted result. Product only uses the selected product reference directly. Changing the choice invalidates dependent versions and approvals. Google's fashion imagery guidance illustrates why both modes matter, especially for shoes, bags and accessories. Apply Meta's own rules to the exported ad. | FR-040–049, G1 to G2, asset dependencies and credit quote. [Google Merchant Center apparel guidance](https://support.google.com/merchants/answer/7348545?hl=en) |
| D3 · Return estimate | Use unit price, user-entered estimated units attributable to this campaign, gross margin, and same-period Meta spend. Display scenario ROAS and estimated contribution after ad spend with their input sources. Sales value requires an explicit sales-volume assumption. Margin affects contribution. Observed conversion tracking is outside the v1 data contract. | FR-115–116, Performance form and labels. [ROAS calculation](https://support.google.com/google-ads/answer/6268637?hl=en), [revenue and conversions](https://support.google.com/google-ads/answer/10040034?hl=en) |

## Working decisions for implementation

**D9 · Supabase Cloud · Owner decision, 2 December 2026.** Use Supabase Cloud for development and verification that needs Postgres. The P0 web and API run without database credentials. Keep reviewed migrations in source control and apply them to a selected cloud project. Redis remains the Taskiq queue service. This updates the database setup and acceptance environment in the [technical plan](TECHNICAL-PLAN.md).

**D10 · App roots and hosting · Owner decision, 2 December 2026.** Keep Next.js in `client/` and FastAPI plus workers in `api/`, each with its own dependency lockfile. Use `client/` as the Vercel project root. **Revised 4 December 2026:** the owner confirmed Google Cloud for the FastAPI API, the worker pools and the scheduler. Follow [architecture v3](../AdAura%20architecture.html): Cloud Run serves the API with TLS at ingress, and workers run with always-on CPU. **Container added 5 December 2026:** `api/Dockerfile` builds one image for every Python process in architecture v3. The default command is `adaura-api` (uvicorn, `PORT`, proxy headers for TLS at ingress); the worker pools run the same image with `python -m adaura.workers.run <pool>`, one process each. Secrets come from the environment (Secret Manager when deployed) and are never copied into the image. `api/compose.yaml` runs the API, the three pools and a local Redis; Postgres stays on Supabase Cloud. Cloud Run service definitions, the always-on worker hosts, the scheduler and the Google project remain unprovisioned.

**D11 · Task queue · Owner decision, 4 December 2026.** Taskiq with Redis is final. Use the `interactive`, `publish` and `batch` pools defined in `api/adaura/workers/brokers.py`. Postgres remains the durable record, and Redis carries work intent and wakeups.

**D12 · Module layout · Owner decision, 4 December 2026.** Follow the domain modules in [architecture v3](../AdAura%20architecture.html). `domain/identity` owns M1 team, roles and Meta connections. `domain/brand` owns M2. `domain/planning` owns the M3 planner and occasion engine. `domain/creative` owns M4–M6. `domain/publishing` owns the M7 Meta saga. `domain/performance` owns M8. `domain/campaigns` owns the M9 campaign core: the 11-state lifecycle, outbox, jobs, progress events and notifications. `domain/billing` owns M10. SSE stays in the API layer and the outbox relay runs in the scheduler process. Client feature folders use the same names.

**D13 · Clerk role keys · Working default, 4 December 2026 · FR-004, FR-005.** Clerk Organization roles are `org:owner`, `org:editor` and `org:viewer`, mapped to AdAura's Owner, Editor and Viewer. Any other role, including Clerk's defaults `org:admin` and `org:member`, fails closed with 403 `role_unmapped` and is mirrored as a removed membership. When the local membership mirror and the token's `o.rol` claim disagree, the less privileged role applies: the token can be stale for its lifetime after a change made in AdAura, and the mirror can be stale until the webhook lands after a change in the Clerk dashboard. A promotion therefore takes effect when the next token is issued (about a minute). Personal accounts stay disabled: every request needs an active organization. The Clerk development instance is configured this way (4 December 2026): its default role set holds only these three roles, the creator role is `org:owner` and the default role is `org:viewer`.

**D14 · Authentication and setup screens · Owner decision, 4 December 2026 · FR-001–005, FR-016.** The owner asked for sign-in, sign-up and business setup to be designed afresh instead of following `01-authentication`. The production screens keep the split photograph/form layout and the shared theme, add a setup tracker (account → business → brand profile) and explain business roles on the business step. The prototype screen remains source evidence for the rest of the theme. Brand onboarding (`02-onboarding`) is unchanged and still follows the UI contract.

**D15 · Brand onboarding backend · Owner decision, 5 December 2026 · FR-016–020.** The first brand slice covers the profile only: guided setup with skip and resume, brand attributes, edit and versioning. Setup state (`not_started`, `deferred`, `complete`) and the resume step live on `brand_profiles`, not a separate onboarding table. The approximate monthly budget is **required** for a complete profile (FR-017 and the UI contract), so the prototype's optional budget is corrected. Competitor references and retrieval (FR-021–023) wait for the job plumbing in P1b. The campaign brand snapshot and the slot check belong to `POST /campaigns`. Website or social "brand resume" has no source requirement and stays out of scope until the owner adds one. Contract: [brand profile](DATA-AND-API.md).

**D16 · Competitor references and minimal job plumbing · Owner decision, 5 December 2026 · FR-018, FR-021–023.** This supersedes the wait in D15: the owner chose to finish onboarding now with a minimal relay and jobs, text-only storage and the FR-018 brand-context reader.
- **References.** They live in `reference_sites` and append-only `reference_documents`. The set is replaced as a whole, with 0–3 URLs. Partial unique indexes enforce the cap of three in the database. A removed site is soft-deleted so its documents keep their source.
- **Fetching.** Only public `http(s)` addresses on ports 80 and 443 are fetched. The worker re-checks every resolved and redirected address and connects only to public IPs. robots.txt is honoured. Limits are 10 s, 2 MiB, three redirects and HTML only.
- **Failure.** A failed retrieval is terminal until a person retries it, and brand context simply omits it (FR-023).
- **Storage.** Text only: there is no embedding column until P3.
- **Jobs and relay.** `jobs` and `outbox` rows are written in the same transaction as the save. `adaura.workers.relay` drains the outbox into the Taskiq pool named on the row. It runs as its own process for now, which D12 places in the scheduler process. It can move there unchanged.
- **Not yet built.** SSE, the reconciler and credit holds remain P1b. *(Built in P1b; see D17–D24.)*

Contract: [references and jobs](DATA-AND-API.md#competitor-references-and-jobs-fr-018-fr-021023).

**D17 · Adapter-first providers · Owner decision, 5 December 2026 · all provider FRs.** No Gemini, Meta or Paddle account exists yet. Every provider sits behind a Protocol with a deterministic fixture or fake. Evidence is labeled `fixture` until a labeled provider account verifies the same path. Gemini is reached through an API key first and Vertex later, behind the same interface. Deployment stays local-first (compose with Supabase Cloud and Upstash), and the Google Cloud definitions are written but not provisioned.

**D18 · Security gates · Owner decision, 5 December 2026.** Every pull request runs:
- pip-audit and `pnpm audit`, plus Dependabot.
- Ruff `S` and `BLE`, Semgrep (`p/python`, `p/owasp-top-ten` and `.semgrep/adaura.yml`) and CodeQL.
- gitleaks in CI and as a pre-commit hook.
- An OWASP ZAP API scan.
- The endpoint matrix (`api/tests/security/test_endpoint_matrix.py`): every route must declare its auth, capability, read-only behaviour and rate bucket, and is called as each role to prove it refuses before reading data.
- import-linter, which keeps `adaura.domain` pure.

Gates are 90% branch coverage on the domain and a 74% unit floor overall. Postgres adapters are covered by the cloud suites. Logs are JSON with redaction, and traces and metrics use OpenTelemetry (no Sentry). The [threat model](THREAT-MODEL.md) is updated with every milestone.

**D20 · Rate limits · Working default, 5 December 2026.** A Redis sliding window per user, business and bucket, measured per minute:

| Bucket | Limit |
| --- | --- |
| Reads | 300 |
| Writes | 60 |
| Generation | 10 |
| Decisions | 20 |
| Event-stream connects | 10 |
| Webhooks (per provider) | 600 |

Each user may hold at most 5 open event streams. The limiter fails open when Redis is unreachable, and the outage is logged. `ADAURA_CACHE_REDIS_URL` may point at a separate evictable Redis; queues stay on the no-eviction one.

**D23 · Sandbox catalog v1 · Owner decision, 5 December 2026 · FR-128–138.**

Plans and top-up:

| Item | Credits | Campaign slots | Accounts |
| --- | --- | --- | --- |
| `sandbox_starter` | 100 | 3 | 1 |
| `sandbox_growth` | 400 | 10 | 3 |
| `sandbox_top_up_50` | 50 | – | – |

All are labeled `SANDBOX TEST` with `pri_sandbox_*` placeholder price IDs.

Operation rates v1:

| Operation | Credits |
| --- | --- |
| `plan.generate` | 1 |
| `model.generate` | 4 |
| `fitting.generate` | 4 |
| `creative.set` | 6 |
| `creative.item_regenerate` | 2 |
| `replacement.generate` | 3 |

A change inserts a new version; rows are never edited. Test entitlements are granted only by an operator through `grant_test_entitlement` and report the source `test_override`.

**D24 · Read-only exemptions and event-stream lifetime · Working default, 5 December 2026 · FR-004, FR-005, FR-123, FR-136.**
- **Allowed while read-only.** Under billing read-only mode, actions that only reduce access or are personal still work: removing a member, revoking an invitation, marking a notification read and changing a member's role. Creating invitations, brand and reference edits, and every paid or delivery action return 403 `read_only`.
- **Event streams.** A stream is authorized when it connects. Membership is then rechecked every 60 s, and the stream closes after 15 minutes with `event: closed` and reason `reconnect`. Closing at Clerk token expiry would reconnect every 60 s.
- **Invitations.** Acceptance and expiry are derived on read: a pending invitation becomes accepted when its email is an active member, and expired after 30 days. No invitation webhook is needed.

**D25 · Campaign objectives and editable fields · Working default, 5 December 2026 · FR-024, FR-030, FR-095.** The objectives are `awareness`, `traffic`, `engagement` and `sales`, which map to Meta's outcome-based objectives at publishing time (P4). Presentation modes are `on_model` and `product_only`. Draft and Review allow every field, and a material change in Review returns the campaign to Draft. After Review only the name can change, and a Completed campaign cannot change. Adding an objective is a migration plus a domain change.

**D27 · Occasion catalog and timing rules · Working default, 5 December 2026 · FR-033–039.** Catalog v1 has 18 entries.
- **Lunar:** Ramadan start, Chand Raat, Eid-ul-Fitr, Eid-ul-Adha and Eid Milad-un-Nabi.
- **Fixed dates:** New Year, Valentine's Day, 11.11, each country's Independence Day and Pohela Boishakh.
- **Rule-based dates:** Mother's Day and Black/White Friday.
- **Maintained:** Diwali and Holi for 2026–2027. These dates need yearly review.
- **Seasons:** winter wedding season and summer lawn season.

Each entry has a lead time, a tone and hashtags. Lunar dates are labeled estimates, and a business override may move one occurrence by up to 3 days. Timing advice is a fixed rule, not model output: start `lead_days` before the occasion; run 2, 3, 5 or 7 ads a week at more than 21, up to 21, up to 7 and up to 3 days remaining; mark the plan compressed once the lead time has passed. Windows span at most 400 days, a business may have 200 custom occasions, and alerts go out 14 days ahead to active Owners and Editors. Changing the catalog is a new migration, which raises `catalog_version`.

**D28 · Business region and timezone · Working default, 5 December 2026 · FR-033–038.** Each business has a market region (`PK`, `IN`, `BD`) and an IANA timezone, which default to PK and `Asia/Karachi`. Only the Owner changes them. The values live in `business_settings`, apart from the Clerk-mirrored `businesses` row. A connected Meta ad account's timezone may later be offered as a suggestion (P4), but it never changes the setting on its own.

**D29 · Campaign stage drives planning and G1 · Working default, 5 December 2026 · FR-025–031, FR-095.** The campaign's `stage` records where planning stands: `brief` → `planning` (a draft is being made) → `plan_review` (waiting for G1) → `creative_input` (approved). Owners and Editors decide G1, which matches the AGENT-WORKFLOW gate table. A decision names the plan version and its fingerprint, and the database rechecks the role, the stage, the latest version and the fingerprint before it stores the decision. Every new plan version, generated or edited, supersedes the standing G1 approval. A material campaign edit (objective, product, description, presentation) is refused while a draft is being made. In `plan_review` or `creative_input` it returns the campaign to `brief` and withdraws the approval. Renaming changes nothing. A draft that fails for good returns the campaign to the stage it came from.

**D30 · Plan rules and charging · Working default, 5 December 2026 · FR-025–029.** A plan is Facebook Feed single image only. It starts no earlier than tomorrow on the business's local date and runs for at most 90 days (91 calendar dates). The budget is an integer in minor units with a currency (PKR, INR, BDT or USD, defaulting to the region's), either daily or for the whole campaign. One to six phases cover the dates in order without gaps. Each phase has 1–14 ads a week and a positive allocation, and the allocations add up to the total spend. There are at most 10 hashtags. The objective, occasion and placement always come from the campaign, never the model. A model draft that breaks a rule gets one corrected attempt with the problems listed; a second failure fails the job. One `plan.generate` credit is held when a draft is asked for (including after a rejection) and charged only when a plan version is stored. Approvals and edits are free.

**D31 · LangGraph checkpoints and planning threads · Working default, 5 December 2026 · FR-030, FR-031, AGENT-WORKFLOW G1.** This carries out the plan's move of the checkpointer from P3 to P2. Checkpoints live in schema `adaura_checkpoint`, whose DDL is pinned from `langgraph-checkpoint-postgres` 3.2 (migrations 0–9); the runtime never calls `setup()`. Only `adaura_worker` has usage on it, through its own small pool (autocommit, no prepared statements, `search_path` set per connection). Each campaign has one planning thread, a `workflow_runs` row. The graph state holds IDs only; brand, product and plan content stays in RLS tables. G1 is an `interrupt()`. The thread resumes with a job ID, and the gate reloads that job and its approval from Postgres instead of trusting the resume value. Gemini is used when `ADAURA_AI_PROVIDER=gemini` and a key is set; `fixture` drafts deterministically (labeled `fixture-planner-v1`); `off` fails planning jobs with a clear message.

**D32 · Image storage, upload checks and the connection budget · Working default, 7 December 2026 · FR-040.** Product images live in one private Supabase Storage bucket, `adaura-private`, with no `storage.objects` policies. Paths are `b/{business}/a/{asset}/{original|clean|preview}`, and generated outputs will use `b/{business}/g/…` from P3.2. The browser uploads through a single-use signed link from an intent that lasts 10 minutes. The original is never served. View links are signed for 300 seconds after an authorization check, for the checked copy and the preview only. The Supabase secret key is read only by the storage adapter. Limits: JPG or PNG, up to 10 MB, at least 600 px on the shortest side, at most 10,000 px a side and 40 megapixels, and 1 to 5 product images per campaign with one main image. Images are decoded only in workers; the stored copy is re-encoded in sRGB with the orientation applied and all metadata removed. A campaign's images can change while its status is Draft or Review. An upload left pending for 24 hours is deleted. The same file uploaded twice makes two assets, with no deduplication across or within businesses. The owner set the session pooler's pool size to 26 on 6 December 2026; one stack may use 13 (API 3, interactive 3 plus 1 checkpoint, publish 2, batch 2, scheduler 2). Detail is in the [data contract](DATA-AND-API.md#product-images-and-creative-inputs-p31--fr-040--d32).

**D35 · Model consent, fittings and their charges · Working default, 7 December 2026 (owner confirmed) · FR-042, D2.** A model is an uploaded photo or a generated image. An uploaded photo needs consent statement `model-consent.v1` confirmed in the same request: "I confirm that I have the right to use this photo in advertising, that every person shown in it has agreed to that, and that every person shown is an adult. I understand AdAura will use the photo to generate images of my products on this person." The database records who confirmed it and when. An Owner or Editor accepts or rejects a fitting, and one fitting per campaign can be accepted. A fitting names its inputs with a fingerprint; when the model, the main product image or the presentation mode changes, fittings that no longer match are marked `superseded`. A fitting delivered after its inputs changed is stored, marked `superseded` and charged, because the image was made. An archived model's files are deleted after 30 days; fitting results are kept as campaign content. The rates stay at 4 sandbox credits for `model.generate` and for `fitting.generate`.

**D37 · AI cost metering · Working default, 7 December 2026 · operating cost.** Every model call writes one append-only `ai_usage` row, including refused and failed calls and the planner's calls, with an estimated cost from a dated copy of the provider's published prices (`2026-12-06`). A model missing from the list is priced at the dearest known rate. Fixture models cost nothing. The credit rates stay sandbox placeholders until live cost is measured.

**D40 (part) · Quote and AI spend guard · Working default, 7 December 2026 (owner confirmed).** `GET /v1/billing/quote` shows the price before the click, and a paid request may carry the quoted `rate_version`; a changed rate answers 409 `quote_changed`. Too few credits answers 402 `insufficient_credits` with `required` and `available` (this replaces the earlier 409). Daily caps from midnight UTC are placeholders: 200 calls and USD 5.00 per business, and USD 50.00 for the platform. A business at its cap gets 429 `ai_budget_reached`; the platform cap answers 503 `ai_paused`. The part of D40 about partial sets belongs to P3.3.

**D26 · Test-operations role · Working default, 5 December 2026 · test environments only.** `adaura_test_ops` may only execute `adaura.grant_test_entitlement`. It cannot read tenant tables, has no `bypassrls`, and is limited to 5 connections. The migration creates it without login. Login is enabled by an operator only on the designated test project, so cloud tests can give fresh businesses campaign slots without connecting as `postgres`. Production keeps it `nologin`.

These are changeable product or engineering defaults. Version policies used by existing runs, snapshots and approvals. Production commercial terms require a priced catalog from the owner.

| Key | Default and verification |
| --- | --- |
| D4 · Tenant and permissions | One Clerk Organization maps to one business with one current brand. A person may belong to several businesses. Owner manages team, accounts, money and all gates. Editor prepares work and may approve G1/G2. Viewer reads. Test each role against the same endpoints, including revocation and organization switching. |
| D5 · Catalog and metering | Seed explicit, labeled Paddle sandbox price IDs and test allowances. Treat a campaign as occupying a slot from creation through all nonterminal states, including recoverable Failed, Rejected and Paused. Completed campaigns release their slot. Reconnection of the same association reuses its account slot. An unfinished abandoned draft still occupies a slot under this default. Rates for model generation, fitting, studio and individual regeneration live in a versioned operation catalog. Reserve a quoted amount only for configured billable work. An unpriced cost-bearing operation stays disabled outside fixtures. |
| D6 · Languages and dates | Start acceptance fixtures with English, Urdu script and Roman Urdu. Preserve script and direction through review, preview and overlays. The working lunar-date default is Unicode ICU’s `islamic-civil` tabular calculation with its Friday civil epoch. Persist the method/version, region and estimated Gregorian date. The round-trip fixture is 1 Shawwal 1447 AH ↔ 20 March 2026. Show this as a planning estimate. A business-specific regional override supplies the displayed planning date and retains the original estimate for reference. [Unicode ICU calendar definitions](https://unicode-org.github.io/icu-docs/apidoc/dev/icu4j/com/ibm/icu/util/IslamicCalendar.CalculationType.html) |
| D7 · Analytics policy | Initial test profile uses adjacent non-overlapping seven-complete-day windows in account time, both at least 1,000 impressions, CTR deterioration of at least 20% relative to a positive prior CTR, and a seven-day item cooldown. Pull active metrics every six hours, allow 24 hours from last successful retrieval for freshness, and mark partially supplied periods separately. Run a weekly digest even without usable metrics. Use only comparable currency, objective, budget period and cost-per-result definition for budget proposals. These are proposed test values, subject to calibration. |
| D8 · Service levels and catalogs | Operating targets and recovery checks in the [technical plan](TECHNICAL-PLAN.md) are engineering test objectives. Provider model IDs, Graph API version, format rules, quota rates, thresholds and retention intervals are pinned configuration with named owners. Capture verified values at integration setup. |

New decisions should include the owner's wording or a source locator, date, affected FRs, superseded default, changes to contracts, and a test that distinguishes old and new behavior. Track their adoption in [progress](PROGRESS.md).
