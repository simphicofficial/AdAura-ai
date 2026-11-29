# AdAura implementation progress

**Baseline reviewed 30 November 2026.** The planning handoff is complete. The supplied prototype runs locally with simulated interactions. No production application scaffold, tracked migration history, worker runtime, deployment configuration, connected provider environment or production acceptance results were present in the supplied workspace. All application milestones below begin at **Planned**.

**Next actionable slice is P0.** Create the web/API workspace, local database and Redis development stack, a health endpoint, typed client and CI smoke check. In parallel, establish whether the team's Meta test assets can exercise both feeds and whether its Paddle sandbox can demonstrate hosted plan changes. Record the accounts' capabilities and redacted results here.

## Handoff inventory

| Deliverable | Status | Evidence |
| --- | --- | --- |
| Reconcile sources and owner decisions | Documented | [Alignment and research](ALIGNMENT.md) |
| Product behavior and acceptance mapping | Documented | [PRD](PRD.md) and [140 individually mapped requirements](REQUIREMENTS-TRACEABILITY.md) |
| Implementation and integration boundaries | Documented | [Technical plan](TECHNICAL-PLAN.md), [data and API](DATA-AND-API.md) and [agent workflow](AGENT-WORKFLOW.md) |
| UI handoff | Prototype supplied and reviewed | [Screen and interaction contract](UI-CONTRACT.md) covers 15 primary screens and five additional states |
| Coding-agent instructions | Documented | [Repository guide](../../AGENTS.md) |

## Delivery board

Use **Planned**, **In progress**, **Blocked**, **Implemented** or **Verified**. Implemented means code exists. Verified requires a linked test or observed integration result. Split a milestone row by FR range when its parts reach different states. The source module assignments and Gantt are historical. Assign an individual owner and due date when work begins.

| Milestone | Status | Depends on | Evidence needed to mark verified |
| --- | --- | --- | --- |
| P0 · Foundation and provider feasibility | Planned | Workspace and authorized test credentials for provider probes | Clean setup, web → API health request and checked-in lockfiles. Record actual Meta, Clerk, Gemini and Paddle capabilities independently of local fixture coverage. |
| P1 · Identity, tenant isolation and quota foundation | Planned | P0 | Two organizations with different roles for the same user. Signed sync, revocation, RLS isolation, ledger/slot concurrency, outbox, replay and test entitlement. |
| P2 · Brand, occasion calendar and planning | Planned | P1 | Partial brand resume, complete immutable draft snapshot, optional competitor failure, guided/fast launch, regional lunar override and G1 resume. |
| P3 · Model, product, creative and review | Planned | P2 | Both creative modes, billed job restart, 3–5 visuals and ≥2 copy variants, review/restore/invalidation and G2. |
| P4 · Meta connections, publishing and recovery | Planned | P1, P3 | OAuth discovery/reconnect, both selected identities, three placement selections, preview and G3, timezone schedule, duplicate submit, partial remote success and reconciliation. |
| P5 · Reporting and approved optimization | Planned | P4 or recorded provider fixtures for independent build | Missing/zero metrics, dated totals vs breakdowns, labeled scenario, decline threshold boundaries, weekly digest, failed replacement and two-sided budget readback at G4/G5. |
| P6 · Billing and entitlements end to end | Planned | P1 plus implemented quota consumers | Confirmed sandbox purchase, monthly grant, monthly-first top-up, duplicate/out-of-order webhook, failed renewal/read-only/recovery, portal and capacity recommendation. |
| P7 · Integrated release evidence | Planned | P0–P6 | Two-tenant full journey; replay after restart; accessibility and operational recovery checks; acceptance result per FR; actual provider restrictions and outstanding defects listed. |

## Dependencies to verify

| Dependency | Current evidence | Next evidence to collect |
| --- | --- | --- |
| Meta app, ad accounts, actor identities, permissions and review | No provider access demonstrated | In a designated test setup, verify discovery, Facebook Page/Instagram identity eligibility, per-feed preview and a paused submission. Record Graph version, effective placements, IDs redacted, and which review/delivery transitions were observed. |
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

For each implementation update, add **date, milestone + FR IDs, owner, code or change reference, environment, command/test or redacted receipt, observed result, open issue and next action**. Label evidence as fixture, local integration, provider sandbox or authorized live observation. A provider access blocker may keep an FR open even when its local recovery tests pass.
