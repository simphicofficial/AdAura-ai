# Working on AdAura

AdAura is a desktop and laptop advertising workspace for fashion businesses. Build single-image paid campaigns for **Facebook Feed and Instagram Feed through one Meta integration**. A human approves the plan, content, initial publication and each proposed live replacement or budget change. An approval always belongs to one business and one specific version.

## Start here

Read the root [README](README.md) for the product overview, current development status and instructions for opening the prototype.

1. Read the [progress tracker](docs/agent/PROGRESS.md) to find the next unstarted slice and its acceptance evidence.
2. Find the exact FR in the [requirements register](docs/agent/REQUIREMENTS-TRACEABILITY.md), then read that feature in the [PRD](docs/agent/PRD.md). The [alignment register](docs/agent/ALIGNMENT.md) records owner amendments, source precedence and working defaults.
3. Use the [technical plan](docs/agent/TECHNICAL-PLAN.md) for build sequence, runtime ownership and deployment. Use the [data and API contract](docs/agent/DATA-AND-API.md) for request shapes, tenancy, state and failure boundaries.
4. For interface work, use the [design theme](design.md) for shared visual decisions and the [UI contract](docs/agent/UI-CONTRACT.md) for screen behavior. Compare the corresponding [prototype](Adaura-Design-Prototype/index.html) and update `design.md` whenever the shared theme changes. For generation, approvals, publishing or optimization follow the [agent workflow](docs/agent/AGENT-WORKFLOW.md).

At the documentation baseline, this workspace contains the source handoff, a static prototype and these guides. The service paths and application commands in the technical plan are targets for scaffolding. Inspect the current checkout and its manifests before executing them. The prototype is a design fixture with its own historical QA records.

Run these from the repository root to orient yourself today. Replace the example FR or route with the one you are implementing.

```powershell
rg --files docs
rg -n 'FR-086' docs/agent
rg -n '09-publishing' Adaura-Design-Prototype
```

## Where to make a change

| Task | Owning surface and tools | Required check |
| --- | --- | --- |
| UI, forms and navigation | Next.js App Router and TypeScript. Compare the same prototype route, state and viewport. Use thin server actions for UI orchestration and the generated API client for domain commands. | Validate keyboard use, error/loading states, role and billing restrictions, and session/organization changes. Test the normal route and a deep link to a locked stage. |
| Auth, business rules and HTTP | FastAPI typed routers/dependencies and domain services. Verify Clerk session and active organization. Resolve local user, business and role before using an ID. | Exercise two tenants, distinct roles, withdrawn membership and a stale revision. Check OpenAPI changes against the web client. |
| Database or assets | Supabase Postgres migrations, restricted roles and RLS, private Supabase Storage, and tenant-filtered pgvector. Use Supabase CLI locally, or a project-scoped connector for the intended authorized environment. | Apply ordered migrations to a clean local DB. Test reads and writes with the actual runtime roles and verify denial across businesses, including signed file URLs. |
| Model output or workflow | Gemini text/image adapters, versioned structured schemas, LangGraph and Postgres checkpoints. Pass authorized asset and brief references to the worker. | Run product-only and model-led scenarios. Repeat after a process restart at an approval or branch failure. Verify charge and output counts. |
| Long jobs, metrics or SSE | Taskiq + Redis, interactive/publish/batch pools, scheduler and transactional outbox. Use the persisted job/operation ID to trace an attempt from API to worker to progress event. | Replay duplicate messages. Drop the Redis wakeup and reconnect the event stream. Verify state and entitlements converge. |
| Meta publishing or budget | Invoke the typed Meta adapter through the approved publish worker, read provider state and persist the step receipt. Research current Meta docs for identities, placements, Graph version and permission scopes. | Test Facebook only, Instagram only and both. Reproduce a controlled timeout after remote success using a fixture and confirm one external effect. Distinguish sandbox/fixture evidence from provider evidence. |
| Billing or entitlements | Paddle sandbox hosted checkout, verified webhook inbox, local credit ledger and portal. Keep provider credentials and signing secrets server-side. | Replay success twice and out of order, then run failed renewal, billing recovery and concurrent generation against the last credit. |

**Choose tools by evidence needed.** To look up a Supabase feature, use its documentation search or official docs. Inspect local tables and policies via the local SQL connection under the runtime role. If using the Supabase connector, check the target project first and use its schema inspection and advisor tools for verification. Use browser automation for screen flows, an HTTP test client for FastAPI, and Postgres/Redis integration tests for concurrent work. Confirm provider effects via signed events or provider readback. A successful UI toast proves only what the UI displayed.

## How to work a slice

**Update the root [README](README.md) with every project change, in the same change set.** Revise the relevant section whenever code, features, setup, configuration, architecture, workflows or documentation change. For internal work, briefly describe its practical effect in the project status or contributor guidance. Before handoff, compare the README with the changes, verify affected links and commands, and keep planned capabilities clearly distinguished from implemented ones. Updating the progress tracker is a separate part of handoff.

- Identify the milestone, FR IDs, tenant and actor, selected input versions and observable result. Use `rg` to locate existing routes, schemas and tests before adding another abstraction.
- Keep provider calls behind adapters. Use deterministic fixtures for routine CI and labeled accounts for provider verification. Check the provider's current primary documentation for version-specific fields. Store a dated capability result at integration time.
- Keep write authority in the API/domain. Queues carry references and work intent. The database records business truth, approvals, credit holds, external mappings and durable progress. Revalidate before external effects.
- Use repository scripts and lockfiles as they appear. During bootstrap, follow P0 to introduce the local stack and documented test entry points. Prototype verification helpers contain machine-specific paths and test simulated browser state.
- Use local or explicitly selected sandbox environments for implementation. Live account changes, real ad spend and commercial billing are distinct operations requiring an authorized business decision. The project specifies Paddle test mode.
- For ambiguous behavior, check [alignment](docs/agent/ALIGNMENT.md) first. Capture new owner choices there, update the affected PRD/contract/acceptance row, and link evidence from progress. Preserve the original Word, HTML diagram and design artifacts as source evidence.
- At handoff, update [progress](docs/agent/PROGRESS.md) with status, changed paths, verification command or provider evidence, result and next action. Mark a feature verified only for the evidence level actually exercised.
