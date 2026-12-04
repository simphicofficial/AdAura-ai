# AdAura implementation progress

**Updated 4 December 2026.** P0 has two standalone app roots. `client/` holds Next.js and its generated API types. `api/` holds FastAPI, LangGraph, Taskiq workers and Supabase Cloud migrations. See the [setup and verification commands](../../README.md#run-the-application).

**Next actionable slice is the rest of P0.** Select a Supabase Cloud test project and verify restricted-role access, readiness and worker receipt replay. Prepare the Google Cloud runtime for FastAPI, the long-running workers and the scheduler. Collect feasibility evidence for Meta, Clerk, Gemini and Paddle. Introduce tenant fixtures, durable job state, outbox relay and scheduler as their owning services are built.

## Handoff inventory

| Deliverable | Status | Evidence |
| --- | --- | --- |
| Reconcile sources and owner decisions | Documented | [Alignment and research](ALIGNMENT.md) |
| Product behavior and acceptance mapping | Documented | [PRD](PRD.md) and [140 individually mapped requirements](REQUIREMENTS-TRACEABILITY.md) |
| Implementation and integration boundaries | Documented | [Technical plan](TECHNICAL-PLAN.md), [data and API](DATA-AND-API.md) and [agent workflow](AGENT-WORKFLOW.md) |
| UI handoff | Prototype supplied and reviewed | [Screen and interaction contract](UI-CONTRACT.md) covers 15 primary screens and five additional states |
| Coding-agent instructions | Documented | [Repository guide](../../AGENTS.md) |

## Delivery board

Use **Planned**, **In progress**, **Blocked**, **Implemented** or **Verified**. Implemented means code exists. Verified requires a linked test or observed integration result. Split a milestone row by FR range when its parts reach different states. The source module assignments and Gantt are historical.

| Milestone | Status | Depends on | Evidence needed to mark verified |
| --- | --- | --- | --- |
| P0 · Foundation and provider feasibility | In progress | Workspace and authorized test credentials for provider probes | [Web, API and worker foundation](../../README.md#workspace-layout). Local verification is recorded below. Provider feasibility remains open. |
| P1 · Identity, tenant isolation and quota foundation | Planned | P0 | Two organizations with different roles for the same user. Signed sync, revocation, RLS isolation, ledger/slot concurrency, outbox, replay and test entitlement. |
| P2 · Brand, occasion calendar and planning | Planned | P1 | Partial brand resume, complete immutable draft snapshot, optional competitor failure, guided/fast launch, regional lunar override and G1 resume. |
| P3 · Model, product, creative and review | Planned | P2 | Both creative modes, billed job restart, 3–5 visuals and ≥2 copy variants, review/restore/invalidation and G2. |
| P4 · Meta connections, publishing and recovery | Planned | P1, P3 | OAuth discovery/reconnect, Facebook Page eligibility, Facebook Feed preview and G3, timezone schedule, duplicate submit, partial remote success and reconciliation. |
| P5 · Reporting and approved optimization | Planned | P4 or recorded provider fixtures for independent build | Missing/zero metrics, dated totals vs breakdowns, labeled scenario, decline threshold boundaries, weekly digest, failed replacement and two-sided budget readback at G4/G5. |
| P6 · Billing and entitlements end to end | Planned | P1 plus implemented quota consumers | Confirmed sandbox purchase, monthly grant, monthly-first top-up, duplicate/out-of-order webhook, failed renewal/read-only/recovery, portal and capacity recommendation. |
| P7 · Integrated release evidence | Planned | P0–P6 | Two-tenant full journey; replay after restart; accessibility and operational recovery checks; acceptance result per FR; actual provider restrictions and outstanding defects listed. |

## Dependencies to verify

| Dependency | Current evidence | Next evidence to collect |
| --- | --- | --- |
| Meta app, ad accounts, actor identities, permissions and review | No provider access demonstrated | In a designated test setup, verify discovery, Facebook Page eligibility, the Facebook Feed preview and a paused submission. Record Graph version, effective placements, IDs redacted, and which review/delivery transitions were observed. |
| Paddle sandbox | Scope specifies test mode. No connected catalog is evidenced. | Confirm price IDs and available portal actions, including FR-139 hosted plan switching. Capture signed payment and renewal events and reconcile balances. If portal switching is unavailable, record the exact dependency against FR-139. |
| Clerk and Supabase | Architecture and data contract documented | Validate chosen Clerk org roles, claim shape, server-side session lookup, webhook replay, private Storage, RLS under the runtime connection pool and restore access in the target test project. |
| Generation and pricing policy | Gemini text/image families specified. Final provider model IDs and commercial values unverified. | Configure a tested model pair, allowed operations, rate card and sandbox catalog. Compare a fitted garment with its source, check brand language and review cost per deliverable. Confirm operating defaults before production use. |

## Evidence log

| Date | Scope | Evidence type and result | Next action |
| --- | --- | --- | --- |
| 2026-11-30 | Repository baseline | Source review. Scope and FRS, architecture and workflow diagrams, prototype implementation, visual exports and recorded QA reconciled. Current FR-001 through FR-140 each have a planned acceptance check. | Begin P0. |
| 2026-11-30 | D1–D3 | Owner selected both Meta feeds and conditional fitting. Owner delegated the sales-input choice. Research-backed decision uses merchant-estimated units with same-period observed spend for scenario ROAS. | Carry the three choices through fixtures, APIs and UI. |
| 2026-11-30 | Documentation verification | Compared the traceability table with the Word document XML. All 140 IDs matched in order. Checked all 90 relative links across the nine guides, 15 route rows against the screen inventory, and P0–P7 against both planning documents. All checks passed. | Attach implementation evidence as each service is built. |
| 2026-11-30 | Repository setup | Initialized the local Git repository on `main`, added the [project README](../../README.md) and documented its ongoing maintenance in the [repository guide](../../AGENTS.md). | Begin the P0 application scaffold. |
| 2026-11-30 | Initial GitHub handoff | Configured the [GitHub repository](https://github.com/simphicofficial/AdAura-ai) as `origin` and added clone instructions for the prototype and specifications. The local Python tooling cache is excluded from version control. | Begin P0 from the shared repository. |
| 2026-11-30 | Product design theme | Documented the [shared theme](../../design.md) from the prototype styles and the Campaign Desk and Creative Studio screens. | Use the guide when porting the prototype into Next.js. |
| 2026-12-02 | P0 scaffold · Codex · prerequisite for FR-119–126 | Local Windows integration. Installed and verified the Next.js app and Python service. OpenAPI generation, drift check, TypeScript, ESLint, Ruff, mypy and production build passed. Two browser tests covered live API liveness, keyboard retry and an unavailable API. | Continue the product flow with P1 identity and tenant context after the remaining P0 checks. |
| 2026-12-02 | P0 worker and configuration · Codex · D9 | Local Redis integration. Nine backend unit tests and the Redis/Taskiq/LangGraph integration test passed. Publish and batch consumers were observed on their own streams. With Redis reachable and cloud credentials absent, the running API returned 200 on liveness and 503 on readiness. | Three cloud tests await a designated project for role isolation, full readiness and replay of a persisted receipt. |
| 2026-12-02 | P0 app roots · Codex · D10 | Windows verification from [client/](../../client) and [api/](../../api). Both locked installs, the OpenAPI comparison, client and API lint and type checks, the production frontend build, nine API unit tests, a native Redis worker test and both Chrome tests passed. The [CI definition](../../.github/workflows/foundation.yml) now runs each app from its own root. | Select the backend hosting service and a Supabase Cloud test project. Three cloud tests were skipped and the hosting configuration awaits deployment. |
| 2026-12-04 | Owner decisions D1, D10–D12 · P0 | Documentation and module-layout change. Phase 1 limited to Facebook Feed (D1 revised); Google Cloud confirmed for API, workers and scheduler (D10); Taskiq + Redis final (D11); domain packages follow architecture v3, adding `api/adaura/domain/campaigns` and `client/src/features/campaigns` for the M9 campaign core (D12). Module ownership assignments removed from the agent docs. From `api/`: `ruff check`, `mypy adaura` and `pytest -m 'not integration'` (9 passed). No route changes, so OpenAPI is unchanged. | Provision the Google Cloud runtime and select the Supabase Cloud test project. |
| 2026-12-04 | P0 → P1a planning · FR-001–005 | Read-only inspection of Supabase project `AdAura` (`xsroxlmxuunbwryzvmur`). Four migrations are applied (`foundation_smoke_results`, `tenancy_foundation`, `runtime_foundation`, `billing_foundation`) and 20 RLS-enabled tables exist in `adaura`. This project is the Supabase Cloud test project, but only the smoke migration is in Git, under a different version. `adaura_api` and `adaura_worker` cannot log in yet. No Vercel project is linked, and no Google Cloud configuration exists yet. Plan revised after the D1 and D10–D12 merge. | Follow the [P1a plan](../superpowers/plans/2026-12-04-p1a-identity-and-tenancy.md). Task 1 records the applied SQL in source control. |
| 2026-12-04 | P1a provider check · Clerk · FR-001–005 | Read-only Clerk connector inspection of application `AdAura`, development instance only. Organizations and forced organization selection are on. Password sign-up is on (minimum 15 characters). The creator role is `org:admin` and only the default role set exists. Context7 confirmed the session token v2 organization claim `o.rol` has no `org:` prefix, pending sessions carry `sts: "pending"`, and Next.js uses `clerkMiddleware()` in `proxy.ts`. Webhook configuration was not visible. | Owner creates `org:owner`/`org:editor`/`org:viewer` and sets the creator role to `org:owner` before P1a Tasks 9–10. |
| 2026-12-04 | P0 schema in source control · P1a Task 1 | Exported all five applied migrations from the `AdAura` history into `api/supabase/migrations/` under their cloud versions. The fifth, `revoke_public_function_execute`, appeared after the morning check. Each file's MD5 matches the recorded statements, and `tests/unit/test_migrations.py` pins the order. Function grants checked: PUBLIC and `anon` execute nothing, and `claim_outbox`/`mark_outbox_dispatched` are worker-only. The security advisor reports one INFO finding, `progress_streams` RLS without policies. It is intended: no runtime-role grants exist and only `SECURITY DEFINER` triggers write it. | Provision runtime logins and a hosted Redis, then run the cloud checks. The migration names a cloud test `test_no_public_function_execute` that is not in Git, so P1a adds it. |

For each implementation update, add **date, milestone + FR IDs, owner, code or change reference, environment, command/test or redacted receipt, observed result, open issue and next action**. Label evidence as fixture, local integration, provider sandbox or authorized live observation. A provider access blocker may keep an FR open even when its local recovery tests pass.
