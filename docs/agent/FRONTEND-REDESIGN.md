# Frontend redesign plan

**Status:** plan, 27 December 2026. Branch `frontend-redesign`. Source: `AdAura-Prototype-Reference (2).zip` (prototype, `IMPLEMENTATION.md`) and `AdAura-Frontend-Guide.md` (41-screen SRS map). This plan implements that guide in the Next.js client. It does not change the backend.

Every phase below ends with a record in the [progress tracker](PROGRESS.md) (what was built, what was verified, which backend conflicts were found, what is open). Every phase that changes the look updates [design.md](../../design.md) in the same commit.

## 1. Decisions to confirm before Phase 1 ships

**28 December 2026:** the owner approved `AdAura-Prototype-Reference/` as the visual reference, which settles F1 and F2. Task order now follows [ADAURA-FRONTEND-TODOS.md](../../ADAURA-FRONTEND-TODOS.md).

The owner's latest direction replaces the Agent OS theme (D50, 13 December 2026). These items are open. Phase 1 uses the proposed answer; change it here if it is wrong.

| # | Question | Proposed answer | Why it matters |
|---|---|---|---|
| F1 | Replace Agent OS (violet and sun) with the prototype palette (onyx, rusty spice, crimson carrot, seashell, bright snow)? | Yes. The guide says the latest prototype is the approved baseline. | Changes every colour token and `design.md`. |
| F2 | Fonts: Geist for controls, Instrument Serif italic for heading accents. Drop Manrope? | Yes. | Changes `layout.tsx` and the type scale in `design.md`. |
| F3 | Stage colours (brief, approval, photos and ads, live) | Keep the four stage families, retuned to the warm palette. | The stage chips depend on them. |
| F4 | Screen count. The guide maps 41 screens (S-01 to S-41). The repo contract (`UI-CONTRACT.md`) has 15 primary screens and 5 states. | Use the guide's 41 entries. Map each one to the existing routes. | Sets the scope of Phases 3 to 11. |
| F5 | The guide's IDs (S-xx, UC-xx, CON-x, NFR-xx, CI-x) are not in this repo. The guide's FR-141 is not our FR-141, which is campaign deletion (added on 28 December 2026). | Keep the guide's IDs in the screen table only. FR numbers come from the traceability register. | Acceptance evidence must use the register. |

## 2. Conflicts between the guide and the backend

These are the frontend and backend conflicts. Each needs an owner decision or an API change before the matching phase.

| # | Guide says | Repo says | Effect |
|---|---|---|---|
| C1 | Plan tiers Starter, Growth and **Scale** (the guide calls it Pro in the prototype, and S-36 says Scale) | The catalog has Starter and Growth. Scale is shown as "not in the catalog" (D23, D49). | S-36 shows only the catalog plans until Scale is decided. |
| C2 | Roles Owner, Editor, Viewer, **plus Admin and Analyst** in some screen rows | API roles are Owner, Editor and Viewer (D13). Any other role is refused. | Team screens (S-06, S-33) use three roles only. |
| C3 | Facebook and **Instagram** eligibility (item 4 of the guide) | Facebook Feed only (D1, revised 4 December 2026). Instagram is out of scope. | Placement UI shows Facebook Feed only. |
| C4 | Scores **1 to 10** per item (FR-072, S-23). The prototype example is 92/100. | 1 to 10 per item, exactly one recommendation (FR-073 to FR-075). | Use the 1 to 10 scale. Remove the 92/100 example. |
| C5 | Onboarding has **three** steps (S-04) | The brand setup has **four** steps (`/onboarding`, README). | Decided: three steps, and the business is created inside them (D75). |
| C6 | Prototype prices and plan names are sample data | Billing reads `GET /v1/billing/plans` and `/rates` (sandbox USD placeholders). | Billing must not show sample prices. |
| C7 | Publishing (S-25 to S-30), performance (S-31, S-32), ad accounts (S-06, S-07, S-34, S-35), and notifications have full designs | Their APIs are not built (P4 and P5 are planned). | These screens ship as designed states on sample data, labelled as preview, until P4 and P5 exist. |
| C8 | Live progress for jobs (CI-2, SSE with polling fallback) | `GET /v1/events` (SSE, replay from `Last-Event-ID`) and `GET /v1/jobs/{id}` exist. Jobs report status and a message, not a percentage. | Show indeterminate progress unless the API supplies a real percentage. |
| C9 | Currency: the guide and prototype show PKR | The API accepts PKR, INR, BDT and USD. Billing is in USD sandbox. | US dollars everywhere (D72). Format money from the API currency, so campaigns saved in another one stay correct. |

## 3. Phases

Each phase lists the guide's screen IDs, the components it builds or reuses, and its acceptance checks. Build the shared components in Phase 2 so later screens reuse them rather than copying them.

### Phase 1: Foundations (tokens, fonts, logo)

- Guide step 01. Map the prototype palette and type to `client/src/app/globals.css` and `layout.tsx`. Keep the existing shadcn token names so components recolour without edits. Old violet and sun names become aliases of the new palette, and a later phase removes them.
- Fonts: Geist (controls) and Instrument Serif italic (`--font-display`, heading accents only), through `next/font/google`.
- Twin A: an SVG logo component with CSS draw motion and a reduced-motion fallback (`components/brand/twin-a.tsx`).
- Contrast: crimson carrot is for fills and highlights only, not body text. Check every text pair at AA.
- Acceptance: typecheck, lint, build; `/status` and `/sign-in` render with the new tokens at 1024, 1280 and 1440 px; reduced motion stops the logo animation.

### Phase 2: Shared components (build once)

Shared components in `components/app/` and `components/feedback/`. Each one is used by at least one screen in Phases 3 to 11.

| Component | States | Used by |
|---|---|---|
| `JobProgress` | queued, running, retrying, partially complete, failed, complete. Indeterminate unless the API gives a percentage. Reconnects the SSE stream and falls back to polling. | S-16, S-22, S-28, S-31 |
| `ApprovalPanel` | gates G1 to G5. Shows the current gate, the authorised actions from the server, and an explicit confirmation. Approving does not publish. | S-12, S-24, S-26, S-32, S-38 |
| `MetricValue` | loading, unavailable, estimated, zero, actual. Shows the period and the source label. | S-08, S-31 |
| `ScoreCard` | score 1 to 10, one reason, one recommendation | S-23 |
| `PlacementPreview` | Facebook Feed only. Shows the eligible Page, image and copy. | S-25 |
| `CreditCost` | price, available balance, and the link to billing when short. Values from `/v1/billing/rates`. | S-16, S-22, S-36 |
| `PermissionNotice` | role limit, read-only mode, expired access | All write screens |
| `ConfirmDialog` | an `AlertDialog` for irreversible actions | S-26, S-27, S-39 |
| `ComparisonViewer` | before and after, with a garment-scale view | S-20, S-32 |
| `FormWizard` | React Hook Form and Zod per step. Keeps inputs on Back. | S-04, S-05, S-10 |
| `EmptyState`, `ErrorState`, `RetryButton` | consistent wording | Everywhere |

New dependencies, added in the phase that first uses them: `react-hook-form`, `@hookform/resolvers`, `zod` (Phase 2), `@tanstack/react-query` only if a screen needs client polling that SSE cannot cover. Read the library docs through Context7 before writing that code.

Acceptance: a `components/` preview page under the stub API; keyboard focus order; reduced motion; RTL text inside generated copy.

### Phase 3: Shell and overview

- S-41 collapsed navigation with labelled tooltips. S-08 workspace overview (pending approvals and active jobs first; unavailable data labelled).
- S-40 screen library: keep it as an internal tool, not a route for customers.
- Business selector, top bar, notifications bell.

### Phase 4: Entry and setup

- S-01 sign-in, S-02 sign-up, S-03 password reset: Clerk, with the restyled shell.
- S-04 onboarding (three steps, D75), S-05 business and brand profile.

### Phase 5: Team and accounts

- S-33 team roles (three roles, C2), S-06 accounts and team.
- S-07 Meta account selection, S-34 reconnection, S-35 restored: designed states only until P4 (C7).

### Phase 6: Campaign planning

- S-09 occasion calendar (server-provided dates, the estimated lunar label; layout as the design, D74).
- S-10 campaign brief (one schema for guided and fast launch), S-11 budget (currency from the API, C9).
- S-12 plan approval (G1, `ApprovalPanel`).

### Phase 7: Creative work

- S-13 to S-17 fashion model (upload with consent, AI direction, result, selection).
- S-18 to S-20 product fitting (inputs, ready, result).
- S-21 creative studio (3 to 5 visuals, at least 2 copy variants, RTL-aware text, restore).
- S-22 credit limit (`CreditCost`). The API is already built (P3); these screens replace the preview data.

### Phase 8: Review and content approval

- S-23 content review (`ScoreCard`, 1 to 10, C4). S-24 content approval (G2).

### Phase 9: Billing

- S-36 plans (catalog only, C1), S-37 top-up checkout (sandbox, server-confirmed balance), S-38 failed renewal (read-only boundary), S-39 portal handoff.
- The billing screen is already wired (D52). Restyle it; do not change its API calls.

### Phase 10: Publishing (blocked on P4)

- S-25 preview and schedule, S-26 final authorisation (G3), S-27 confirmation, S-28 recoverable failure, S-29 error details, S-30 platform review.
- Ship as designed states on sample data, labelled as preview, until P4 exists (C7).

### Phase 11: Performance (blocked on P5)

- S-31 performance and optimisation, S-32 creative refresh (G4). Budget redistribution (G5) belongs here too.
- Charts use the `chart.tsx` wrapper. Missing values stay missing; they are never shown as zero.
- Ship as designed states until P5 exists (C7).

## 4. Acceptance for every phase

- Widths 1024, 1280 and 1440 px. Mobile check at 390 px for any screen that is changed.
- Keyboard-only path through each screen, visible focus, and a logical focus order.
- Loading, empty, error, permission and read-only states on each screen.
- Reduced motion respected. Contrast checked for text pairs.
- The typed API client is used for data. Sample data is labelled "Preview" and never saved or charged.
- `pnpm typecheck`, `pnpm lint`, `pnpm build` and `pnpm test:e2e` pass, or the failing test is named with its cause.

## 5. Working rules

- One phase per commit. Each commit message is 2 or 3 lines.
- After each phase, report: what was built, verified results, backend conflicts found, and what is open.
- Reuse components from Phase 2. Do not copy markup between screens.
- Update `design.md` and the README project status when the theme or the screens change.
