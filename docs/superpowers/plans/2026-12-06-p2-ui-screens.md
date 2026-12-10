# P2-UI Implementation Plan: campaign desk, brief, plan approval, occasion calendar and competitor references

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** proposed on 6 December 2026, awaiting the owner's approval. **Milestone:** P2 (closes its screen work). **Requirements:** FR-021–023 (screens), FR-024–038, FR-092, FR-093 (P2 part), FR-095. **Decision to record:** D35.

**Goal:** Build the Next.js screens for the P2 API that already exists, so a new or returning member can go from the Campaign desk to an approved plan (G1) in the browser.

**Architecture:** Server components read through `getAuthorizedApiClient()`; every write is a thin server action that checks the Clerk session, calls one API route and maps the error envelope to a message. No business rule is re-implemented in the client: the API decides roles, revisions, lifecycle and the G1 fingerprint. Long work (plan drafting) is followed by polling `GET /v1/jobs/{id}` from a small client component, then `router.refresh()`.

**Tech Stack:** Next.js 16.4 App Router, React 19.3, TypeScript 5.9, `openapi-fetch` with generated `src/server/api-schema.d.ts`, Clerk 7.10, Playwright 1.65 against `tests/e2e/support/stub-api.mjs`. No new dependencies.

**Spec:** [UI contract](../../agent/UI-CONTRACT.md) rows `03`, `04`, `05`, `06`, `11` and the event table; [PRD](../../agent/PRD.md) FR-021–038, FR-092–095; [technical plan P2 row](../../agent/TECHNICAL-PLAN.md); prototype screens `Adaura-Design-Prototype/screens/{03-brand-profile,04-overview,05-campaign-brief,06-plan-approval,11-occasion-calendar}.png`; [design theme](../../../design.md).

## Global Constraints

- **Facebook Feed only (D1).** The prototype shows Instagram Feed and a 60/40 split. Do not render Instagram anywhere. Placement is shown as the fixed text "Facebook Feed · single image", never as a choice (FR-026).
- **Money** is always `amount_minor` plus `currency` (`PKR`, `INR`, `BDT`, `USD`). Display with `Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: 0 })` on `minor / 100`. Inputs take whole units and send `Math.round(value * 100)`.
- **Writes** go through server actions that start with `if (!clerkConfigured()) redirect("/sign-in")` and `auth()` → redirect when `userId` or `orgId` is missing (same as `features/brand/actions.ts`).
- **`Idempotency-Key`** is sent on `POST /v1/campaigns`, `POST /v1/campaigns/{id}/plans`, `POST /v1/campaigns/{id}/decisions` and `POST /v1/occasions`. The key is generated once when the form is rendered (hidden input `idempotency_key`, `crypto.randomUUID()` on the server), so a double click or resubmit reuses it.
- **Revisions:** every edit sends the `expected_revision` (campaigns, business settings) or the plan `version` it was shown. A `stale_revision` or `stale_version` refusal shows the API message and a "Reload" link; the form keeps the typed values.
- **Roles:** render forms only when the response says the member may edit (`can_edit`, or the `edit_brand_and_drafts` capability from `/v1/me`). A Viewer sees the same data read-only. The API still enforces it.
- **Out of scope here:** product image upload (P3.1), model and fitting (P3.2), Desk metric cards and performance chart (P5), the notification bell and SSE progress (use job polling now). Show none of them; no placeholder controls.
- **Layout:** follow `design.md`: next action is a filled button with a specific label, status badges carry text, focus ring 2 px `#8257AA` with 3 px offset, Desk inspector moves under the table at ≤1020 px, navigation drawer at ≤700 px.
- **Copy:** sentence case, specific button labels exactly as written in this plan.

## Review Focus

1. **Double submit on Create campaign or Approve plan** must create one draft or one approval. Test: Task 4 "a double submit creates one campaign".
2. **A stale tab approving a plan** that was edited elsewhere must be refused and must offer the new version. Test: Task 6 "approving an outdated version shows the reload message".
3. **A Viewer opening a deep link** to `/campaigns/new` or the plan page must see no write controls and no error page. Test: Task 4 and Task 6 Viewer tests.
4. **A plan draft that fails** must stop the spinner, show the job's `user_message` and offer "Draft the plan again". Test: Task 5 "a failed draft offers another attempt".
5. **A campaign of another business** (or after switching business) must show "Campaign not found", not a crash. Test: Task 5 "an unknown campaign id shows not found".

---

## File structure

| Path | Responsibility |
| --- | --- |
| `client/src/server/actions.ts` (create) | `requireSession()`, `apiError(body)`, `newIdempotencyKey()` shared by all server actions |
| `client/src/features/brand/actions.ts` (modify) | Use `requireSession` and `apiError` from the shared module; behavior unchanged |
| `client/src/features/shared/format.ts` (create) | `formatMoney`, `formatDay`, `daysLabel` |
| `client/src/features/shared/job-watcher.tsx` (create) | Client component that polls a job and refreshes the page |
| `client/src/features/shared/job-actions.ts` (create) | Server action `readJob(jobId)` |
| `client/src/features/brand/references-panel.tsx`, `references-actions.ts` (create) | Competitor references UI (FR-021–023) |
| `client/src/features/campaigns/*` (create) | Desk table, inspector, stage labels, create form, campaign edit form, actions |
| `client/src/features/planning/*` (create) | Plan request form, proposal editor, approval view, actions |
| `client/src/features/occasions/*` (create) | Month grid, occasion list, timing panel, custom occasion and override forms, actions |
| `client/src/app/(workspace)/desk/page.tsx` (modify) | Campaign list, inspector, brand setup card, upcoming occasion card |
| `client/src/app/(workspace)/campaigns/new/page.tsx` (create) | Create with fast-launch prefill |
| `client/src/app/(workspace)/campaigns/[id]/page.tsx` (create) | Brief: details, guide, plan request, editable proposal |
| `client/src/app/(workspace)/campaigns/[id]/plan/page.tsx` (create) | Expanded plan and G1 |
| `client/src/app/(workspace)/occasions/page.tsx` (create) | Occasion calendar |
| `client/src/app/(workspace)/layout.tsx` (modify) | Nav link "Occasion calendar" |
| `client/src/app/globals.css` (modify) | Styles for the new screens, using existing tokens |
| `client/tests/e2e/support/stub-p2.mjs` (create) | In-memory campaigns, plans, jobs, occasions, references for the stub API |
| `client/tests/e2e/support/stub-api.mjs` (modify) | Delegate unknown routes to `stub-p2.mjs` |
| `client/tests/e2e/{references,desk,campaign-brief,plan-approval,occasions}.spec.ts` (create) | Browser acceptance |

The stub keeps the established pattern: Next.js calls the API from the server, so Playwright cannot intercept it; the stub on port 8109 behind app port 3109 plays the API. The real rules stay covered by the API cloud tests.

---

### Task 1: Shared plumbing and the P2 stub

**Files:**
- Create: `client/src/server/actions.ts`, `client/src/features/shared/format.ts`, `client/src/features/shared/job-watcher.tsx`, `client/src/features/shared/job-actions.ts`, `client/tests/e2e/support/stub-p2.mjs`
- Modify: `client/src/features/brand/actions.ts`, `client/tests/e2e/support/stub-api.mjs`, `client/src/app/(workspace)/layout.tsx`
- Test: `client/tests/e2e/brand.spec.ts` (existing, must still pass)

**Interfaces:**
- Produces:
  - `requireSession(): Promise<void>` — redirects to `/sign-in` when Clerk is unconfigured or there is no user or organization.
  - `apiError(body: unknown): { code: string; message: string; fieldErrors: Record<string, string> }` — reads the API envelope; `fieldErrors` keeps the API's keys as sent (for example `urls.1`, `phases.0.ends_on`); `code` falls back to `"unexpected_response"`.
  - `newIdempotencyKey(): string` — `crypto.randomUUID()`.
  - `type ActionState = { status: "idle" | "saved" | "error"; code?: string; message?: string; fieldErrors?: Record<string, string> }`.
  - `formatMoney(minor: number, currency: string): string`, `formatDay(iso: string): string` (`"23 Oct 2026"`, `en-GB`, UTC), `daysLabel(days: number): string` (`0` → `"Today"`, `1` → `"Tomorrow"`, `n` → `"In n days"`, negative → `"n days ago"`).
  - `readJob(jobId: string): Promise<{ status: string; userMessage: string | null } | null>` server action.
  - `<JobWatcher jobId={string} label={string} />` — polls `readJob` every 2 s while status is `queued`, `running` or `retrying`; on any other status calls `router.refresh()` and stops. Renders `<p role="status">{label}…</p>`. Stops after 90 s with "This is taking longer than usual. Reload to check again."
  - Stub: `POST /__stub/p2-reset` (body `{ brandComplete?: boolean, campaigns?: number, role?: "owner" | "viewer" }`), `POST /__stub/fail-next-plan`, `POST /__stub/edit-plan-elsewhere` (body `{ campaignId }`), `GET /__stub/campaigns-count` → `{ count }`.

- [ ] **Step 1:** Write `stub-p2.mjs` exporting `handleP2(request, response, url, send): boolean`. It keeps in memory: brand references (`max_references: 3`), campaigns (shape of `CampaignDetail` with a `guide` built from the stage list `brief → planning → plan_review → creative_input`), plan versions (shape of `PlanOut`, fingerprint = sha256 of `JSON.stringify(brief)`), decisions, jobs and an occasion catalog with three fixed entries relative to the stub's `today` (pinned `2026-10-20`, region `PK`, timezone `Asia/Karachi`): a custom "Autumn edit launch" on `2026-10-30` (10 days), a custom "Mehndi showcase" on `2026-11-04` (15 days), an estimated lunar "Eid-ul-Fitr" with `method: "islamic-civil"`, `estimated_date` `2027-03-10` and `adjustable: true`, and a seasonal "Winter wedding season" (regions `PK`, `IN`). Override rule: more than 3 days from `estimated_date` is `422 override_out_of_range`. Rules it must apply, matching the API: create needs a complete brand (`409 brand_incomplete`), idempotent by key; a plan request creates a job that succeeds on the next `GET /v1/jobs/{id}` (or fails once after `fail-next-plan`), then stores version 1 and moves the stage to `plan_review`; `PATCH` plan makes version n+1; a decision with a wrong version or fingerprint is `409 stale_version`; approval moves the stage to `creative_input`; a rejection starts a new draft job; a fourth reference is `409 too_many`; viewer role answers `403 forbidden` on every write and `can_edit: false`.
- [ ] **Step 2:** In `stub-api.mjs`, before the final 404, `if (handleP2(request, response, url, send)) return;`. `/v1/me` returns `role` and `capabilities` from the stub's current role.
- [ ] **Step 3:** Create `server/actions.ts` and `features/shared/*` with the signatures above. Move `errorBody` from `brand/actions.ts` to `apiError`; `saveBrand` keeps stripping `fields.` itself.
- [ ] **Step 4:** Add `<NavLink href="/occasions">Occasion calendar</NavLink>` under Campaign desk in the workspace layout.
- [ ] **Step 5:** Run from `client/`: `pnpm typecheck && pnpm lint && pnpm build`. Expected: all pass. Then `pnpm test:e2e brand.spec.ts identity.spec.ts`. Expected: same pass count as before (12 identity with Clerk keys; brand tests pass).
- [ ] **Step 6:** Commit `Add shared action helpers, job watcher and P2 stub API`.

### Task 2: Competitor references on Brand profile and onboarding (FR-021–023)

**Files:**
- Create: `client/src/features/brand/references-panel.tsx`, `client/src/features/brand/references-actions.ts`, `client/tests/e2e/references.spec.ts`
- Modify: `client/src/app/(workspace)/brand/page.tsx`, `client/src/app/onboarding/page.tsx` (step 4 only)

**Interfaces:**
- Consumes: `requireSession`, `apiError`, `ActionState`, `formatDay` (Task 1).
- Produces: `saveReferences(prev: ActionState, form: FormData): Promise<ActionState>` (reads `url_0..url_2`, drops blanks, `PUT /v1/brand/references {urls}`), `retryReference(referenceId: string): Promise<ActionState>` (`POST /v1/brand/references/{id}/retry`), `<ReferencesPanel data={ReferencesResponse} />`.

- [ ] **Step 1: Write the failing tests** in `references.spec.ts`:

```ts
test("saves zero and three references and shows each status", async ({ page }) => {
  await page.goto(`${origin}/brand`);
  const panel = page.getByRole("region", { name: "Competitor references" });
  await expect(panel.getByText("No competitor references yet.")).toBeVisible();
  for (const [i, url] of ["https://a.example", "https://b.example", "https://c.example"].entries())
    await panel.getByLabel(`Competitor website ${i + 1}`).fill(url);
  await panel.getByRole("button", { name: "Save references" }).click();
  await expect(panel.getByText("Reading")).toHaveCount(3);
  await expect(panel.getByLabel("Competitor website 4")).toHaveCount(0);
});
test("a failed reference shows its reason, offers retry and does not block planning", async ({ page }) => {
  // Stub: a URL containing "unreachable" ends as failed with "The site could not be reached."
  await page.goto(`${origin}/brand`);
  const panel = page.getByRole("region", { name: "Competitor references" });
  await panel.getByLabel("Competitor website 1").fill("https://unreachable.example");
  await panel.getByRole("button", { name: "Save references" }).click();
  await expect(panel.getByText("Could not read")).toBeVisible();
  await expect(panel.getByText("The site could not be reached.")).toBeVisible();
  await expect(panel.getByText("Campaigns can still be planned without it.")).toBeVisible();
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(panel.getByText("Reading")).toBeVisible();
});
test("an invalid address shows the field error under that input", async ({ page }) => {
  // Stub: a localhost address in position 2 answers 422 with field_errors {"urls.1": "Enter a public website address."}
  await page.goto(`${origin}/brand`);
  const panel = page.getByRole("region", { name: "Competitor references" });
  await panel.getByLabel("Competitor website 2").fill("http://localhost");
  await panel.getByRole("button", { name: "Save references" }).click();
  await expect(panel.getByLabel("Competitor website 2")).toHaveAttribute("aria-invalid", "true");
  await expect(panel.getByText("Enter a public website address.")).toBeVisible();
});
test("a Viewer sees the references without inputs", async ({ page, request }) => {
  await request.post(`${stubApi}/__stub/p2-reset`, { data: { role: "viewer" } });
  await page.goto(`${origin}/brand`);
  const panel = page.getByRole("region", { name: "Competitor references" });
  await expect(panel.getByRole("button", { name: "Save references" })).toHaveCount(0);
});
```

- [ ] **Step 2:** Run `pnpm test:e2e references.spec.ts`. Expected: FAIL (region not found).
- [ ] **Step 3:** Build the panel: a `<section aria-labelledby>` titled "Competitor references", helper text "Up to three public websites. AdAura reads them in the background for planning context.", three URL inputs labelled "Competitor website 1–3" (`type="url"`), button "Save references". Each saved reference lists its URL, a status badge (`pending` → "Reading", `ready` → "Ready", `failed` → "Could not read"), `retrieved_at` via `formatDay`, the `failure_message`, a "Try again" button for failed ones and the line "Campaigns can still be planned without it." When any reference is `pending`, render `<JobWatcher>` for its `job_id`. Add the panel below the brand editor on `/brand` and under the budget fields on onboarding step 4 (saved by its own form so the wizard's Finish is unaffected).
- [ ] **Step 4:** Run `pnpm test:e2e references.spec.ts brand.spec.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `Add competitor references to Brand profile and onboarding`.

### Task 3: Campaign desk list and inspector (FR-092, FR-093, FR-095, FR-038 surface)

**Files:**
- Create: `client/src/features/campaigns/stages.ts`, `client/src/features/campaigns/campaign-table.tsx`, `client/src/features/campaigns/campaign-inspector.tsx`, `client/tests/e2e/desk.spec.ts`
- Modify: `client/src/app/(workspace)/desk/page.tsx`, `client/src/app/globals.css`

**Interfaces:**
- Consumes: `formatMoney`, `formatDay`, `daysLabel` (Task 1); `SetupCard` (existing).
- Produces:
  - `statusLabel(status: CampaignStatus): string` — `draft` "Draft", `review` "Awaiting approval", `active` "Active", `paused` "Paused", others title-cased from the enum.
  - `nextStep(c: { id: string; stage: string }): { label: string; href: string | null }` — `brief` → "Plan campaign", `/campaigns/{id}`; `planning` → "Drafting plan", `/campaigns/{id}`; `plan_review` → "Review plan", `/campaigns/{id}/plan`; `creative_input` → "Add product images", `null` (P3); anything else → "Open campaign", `/campaigns/{id}`.
  - Desk URL state: `?tab=all|review|draft&q=<text>&campaign=<id>`.

- [ ] **Step 1: Write the failing tests** in `desk.spec.ts`:
  - "a new business sees the empty state and Create campaign" — `p2-reset {campaigns: 0, brandComplete: true}`; expect text "No campaigns yet." and link "Create campaign" → `/campaigns/new`.
  - "the list shows each campaign with status, placement and next step" — seed 3; row cells contain "Facebook Feed", the status label and the next-step link from `nextStep`.
  - "tabs and search filter the list and say when nothing matches" — tab "Needs review" shows only `plan_review` rows; search "zzz" shows "No campaigns match these filters." and a "Clear filters" link.
  - "selecting a row opens the inspector with objective, brand version and history" — click row name; inspector heading equals the name; shows "Objective", "Brand version v1", "Placement Facebook Feed", the latest plan budget via `formatMoney` or "No plan yet", and the status history list.
  - "an incomplete brand shows the setup card and Create campaign explains why" — `brandComplete: false`; setup card visible; "Create campaign" still links to `/campaigns/new`.
  - "the next occasion within 14 days is shown" — card "Upcoming occasion" with "Autumn edit launch", "In 10 days", link "View calendar".
- [ ] **Step 2:** Run `pnpm test:e2e desk.spec.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. The page loads in parallel `GET /v1/campaigns?status=` (`draft` for the Draft tab, none otherwise; the Needs review tab filters `stage === "plan_review"` on the page), `GET /v1/brand`, `GET /v1/occasions` (default window) and, when `campaign` is set, `GET /v1/campaigns/{id}` and `GET /v1/campaigns/{id}/plans` then the newest version. Search filters loaded rows by name or product, case-insensitive. Show "Showing n campaigns" and a "Load more" link when `next_cursor` is set (`?cursor=`). The selected row gets `aria-current="true"` and the lilac style. The inspector's next action is the filled button from `nextStep`. The occasion card uses the first occasion whose `status` is `upcoming` or `today` and `days_remaining <= 14`.
- [ ] **Step 4:** Run `pnpm test:e2e desk.spec.ts identity.spec.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `Show campaigns, filters and inspector on the Campaign desk`.

### Task 4: Create a campaign with fast launch (FR-024, FR-032, FR-017 gate)

**Files:**
- Create: `client/src/app/(workspace)/campaigns/new/page.tsx`, `client/src/features/campaigns/create-form.tsx`, `client/src/features/campaigns/actions.ts`, `client/tests/e2e/campaign-create.spec.ts`

**Interfaces:**
- Consumes: Task 1 helpers.
- Produces: `createCampaign(prev: ActionState, form: FormData): Promise<ActionState>` — sends `{name, objective, product_name, product_description, presentation_mode}` with header `Idempotency-Key: form.get("idempotency_key")`; on 201 redirects to `/campaigns/{id}`; carries `?occasion=<id>&occurrence=<key>` through to that URL when present. `updateCampaign(prev, form)` is added in Task 5 in the same file.

- [ ] **Step 1: Write the failing tests:**
  - "fast launch prefills from the brand and the last campaign and says where each value came from" — stub prefill returns sources `{product_name: "history", objective: "history", presentation_mode: "brand"}`; fields hold those values; each shows the hint "From your last campaign" or "From your brand profile".
  - "with no history the form still opens with brand values" — `campaigns: 0`; objective empty, presentation mode filled, no "From your last campaign" text.
  - "an incomplete brand blocks creation and links to the missing step" — `brandComplete: false`; the page shows "Complete the brand profile before creating a campaign." and link "Finish brand setup" → `/onboarding`; no submit button.
  - "a double submit creates one campaign" — click "Create draft" twice quickly (`dblclick`); land on `/campaigns/<id>`; `GET __stub/campaigns-count` returns 1.
  - "a Viewer opening /campaigns/new sees that only Owners and Editors can create" — no form.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Page loads `GET /v1/campaigns/prefill` and `/v1/me`. Fields: "Campaign name", "Campaign objective" (select: Awareness, Traffic, Engagement, Sales), "Product or collection", "Product description" (optional), "How should the product appear?" (radio: "On a model", "Product only"). Placement line "Facebook Feed · single image" as text. A "Guided mode" note lists what happens next from the guide stages. Submit label "Create draft". Field errors under fields from `field_errors`.
- [ ] **Step 4:** Run `pnpm test:e2e campaign-create.spec.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `Add campaign creation with fast-launch prefill`.

### Task 5: Campaign brief, plan request and editable proposal (FR-025–032, FR-095)

**Files:**
- Create: `client/src/app/(workspace)/campaigns/[id]/page.tsx`, `client/src/features/campaigns/guide-steps.tsx`, `client/src/features/campaigns/details-form.tsx`, `client/src/features/planning/request-form.tsx`, `client/src/features/planning/proposal-form.tsx`, `client/src/features/planning/actions.ts`, `client/tests/e2e/campaign-brief.spec.ts`
- Modify: `client/src/features/campaigns/actions.ts`

**Interfaces:**
- Consumes: Task 1 helpers, `JobWatcher`; `nextStep` (Task 3).
- Produces:
  - `updateCampaign(prev, form)` — `PATCH /v1/campaigns/{id}` with only changed fields plus `expected_revision`.
  - `requestPlan(prev, form)` — `POST /v1/campaigns/{id}/plans` with `PlanStart` (`occasion_id`, `occurrence`, `starts_on`, `budget_minor`, `budget_kind`, `currency`, `notes`), `Idempotency-Key`; on 202 redirects to `/campaigns/{id}?job={job_id}`.
  - `editPlan(prev, form)` — `PATCH /v1/campaigns/{id}/plans/{version}` with `PlanEdit` (audience, key_message, tone, starts_on, ends_on, budget, phases, hashtags); on success redirects to `/campaigns/{id}/plan`.
  - Phase form fields are named `phases.{i}.name|starts_on|ends_on|ads_per_week|allocation`; `allocation` is whole units.

- [ ] **Step 1: Write the failing tests:**
  - "the guide shows each stage, what it needs and the next action" — stepper items "Brief", "Plan", "Plan approval", "Product images" with `aria-current="step"` on the current one; the next-action sentence from `guide.next_action`.
  - "drafting a plan shows progress and then the editable proposal" — fill "Start date", "Budget" 60000, budget type "Lifetime", choose occasion "Autumn edit launch · 30 Oct 2026", click "Draft the plan"; expect status "Drafting your plan…", then heading "Your proposed campaign" with "PKR 60,000", "Facebook Feed", audience input, phases list and hashtags including the occasion's.
  - "editing the proposal saves a new version and opens the plan review" — change audience and one phase allocation, "Save and review plan"; URL `/plan`, text "Version 2".
  - "a failed draft offers another attempt" — `fail-next-plan`; after the watcher stops: "The plan could not be drafted." plus the job `user_message` and button "Draft the plan again".
  - "changing the product after approval asks for a new plan" — approved campaign; change "Product or collection", save; banner "The plan approval was withdrawn because the campaign changed. Draft or review the plan again." The banner shows when the newest G1 approval in `PlanList.decisions` has `superseded_at` set and no later standing approval exists (the stub sets `superseded_at` on a material edit, as the API does).
  - "an unknown campaign id shows not found" — `/campaigns/00000000-0000-0000-0000-000000000000` → heading "Campaign not found" and link "Back to Campaign desk".
  - "a Viewer sees the brief and proposal without inputs".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. The page loads `GET /v1/campaigns/{id}`, `GET /v1/campaigns/{id}/plans`, the newest version and `GET /v1/occasions` for the occasion select (options `"{name} · {formatDay(date)}"`, value `"{occasion_id}|{occurrence}"`, preselected from `?occasion=&occurrence=`). Layout per prototype `05`: left "Campaign details" card (details form; fields outside `editable_fields` are read-only text), brand note "Your brand is already here." with the brand version, right dark panel "Your proposed campaign". The request form shows only when there is no plan or the latest decision is a rejection; while `?job=` is set and not terminal it shows `<JobWatcher label="Drafting your plan">`. The proposal form shows when a plan exists and the stage is `plan_review`; Save is "Save and review plan", plus a secondary link "Review full plan" without saving. A 409 `plan_in_progress` on details shows the API message.
- [ ] **Step 4:** Run `pnpm test:e2e campaign-brief.spec.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `Add the campaign brief with plan drafting and an editable proposal`.

### Task 6: Expanded plan and G1 approval (FR-025–030)

**Files:**
- Create: `client/src/app/(workspace)/campaigns/[id]/plan/page.tsx`, `client/src/features/planning/plan-view.tsx`, `client/tests/e2e/plan-approval.spec.ts`
- Modify: `client/src/features/planning/actions.ts`

**Interfaces:**
- Consumes: Task 1 helpers; `editPlan`, `requestPlan` (Task 5).
- Produces: `decidePlan(prev, form)` — `POST /v1/campaigns/{id}/decisions` with `{gate: "g1", target_version, fingerprint, decision, feedback}` from hidden inputs and the feedback textarea, `Idempotency-Key`. Approved → redirect `/campaigns/{id}?approved=1`. Rejected → redirect `/campaigns/{id}?job={job_id}`.

- [ ] **Step 1: Write the failing tests:**
  - "the plan shows audience, schedule, budget, placement and the brand version it used" — headings "Audience and placement", "Timing and narrative", "Budget"; "Facebook Feed · single image"; each phase as "23 Oct 2026 · {name}" with "{n} ads per week"; total via `formatMoney`; "Brand version v1"; "Version 1".
  - "approving the shown version records G1 and moves on" — "Approve plan"; land on the brief with "Plan approved." and next action "Add product images".
  - "approving an outdated version shows the reload message" — load page, `edit-plan-elsewhere`, click "Approve plan"; expect "The plan changed since you loaded it. Reload and review it again." and link "Load the latest plan"; nothing approved.
  - "asking for changes drafts a new version with the feedback" — fill "What should change?", "Ask for a new draft"; watcher, then "Version 2".
  - "previous versions and decisions are listed" — after two versions: list "Plan history" with both versions, decision, role and date.
  - "a Viewer sees the plan but no decision buttons" — text "Only an Owner or Editor can approve this plan."
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement per prototype `06`: idea banner (name, `key_message`, `rationale`), three cards, brand context note, footer with "Back to editing" (→ `/campaigns/{id}`), "Ask for a new draft" (outlined, opens the feedback field) and "Approve plan" (filled). The decision buttons render only when the stage is `plan_review`, the shown version is the newest and the member can edit. A `?version=n` query shows an older version read-only with the note "This is an earlier version."
- [ ] **Step 4:** Run `pnpm test:e2e plan-approval.spec.ts campaign-brief.spec.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `Add the expanded plan view and G1 approval`.

### Task 7: Occasion calendar (FR-033–038)

**Files:**
- Create: `client/src/app/(workspace)/occasions/page.tsx`, `client/src/features/occasions/month-grid.tsx`, `client/src/features/occasions/occasion-list.tsx`, `client/src/features/occasions/timing-panel.tsx`, `client/src/features/occasions/custom-form.tsx`, `client/src/features/occasions/override-form.tsx`, `client/src/features/occasions/actions.ts`, `client/tests/e2e/occasions.spec.ts`

**Interfaces:**
- Consumes: Task 1 helpers.
- Produces:
  - `monthCells(month: string /* "2026-10" */): { date: string; inMonth: boolean }[]` — Monday-first, whole weeks (35 or 42 cells), computed in UTC.
  - `addOccasion(prev, form)` — `POST /v1/occasions` (`name`, `starts_on`, `ends_on`, `region`, `hashtags` split on spaces or commas, max 5, `lead_days`, `note`), `Idempotency-Key`.
  - `removeOccasion(id)` — `DELETE /v1/occasions/{id}`.
  - `setOverride(prev, form)` / `clearOverride(id, occurrence)` — `PUT` / `DELETE /v1/occasions/{id}/override`.
  - `saveBusinessSettings(prev, form)` — `PATCH /v1/business` `{region, timezone, expected_revision}` (Owner only).
  - URL state: `?month=YYYY-MM&region=PK|IN|BD&selected=<occasion_id>|<occurrence>`.

- [ ] **Step 1: Write the failing tests:**
  - "the month grid shows today, campaign phases and occasions" — `month=2026-10`; cell 20 has `aria-current="date"`; cell 30 contains "Autumn edit launch".
  - "an estimated lunar date is labelled and can be adjusted within three days" — select Eid; panel shows "Estimated date" and "Calculated with the islamic-civil calendar"; set override +1 day, save; panel shows the new date and "Estimated 20 Mar 2026"; an override of +5 days shows "A planning date can move at most 3 days from the estimate."
  - "days remaining and timing advice follow the business date" — Autumn edit launch: badge "In 10 days", suggested start, "{n} ads per week", tone, phase list, hashtags as chips.
  - "region filter changes the list" — select "India"; Pakistan-only entries disappear.
  - "a custom occasion is added and removed" — "Add occasion" opens a form; save "Summer sale" on 2026-10-25; appears in grid and list; "Remove" removes it.
  - "Plan this campaign carries the occasion into a new campaign" — link goes to `/campaigns/new?occasion=…&occurrence=…`.
  - "occasions within 14 days carry a reminder note" — the "Autumn edit launch" item (10 days) shows "In your reminders"; "Mehndi showcase" (15 days) does not. The label is derived on the page: `status` is `upcoming` or `today` and `0 <= days_remaining <= 14`, the same window the alert scan uses.
  - "a Viewer sees the calendar without Add, Adjust or Remove".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement per prototype `11`. The grid is a `<table>` with day headers and each occasion as text inside its date cell (no colour-only meaning; the legend uses labels). "Looking ahead" lists the API's occasions in order with `daysLabel`, kind label ("Your custom occasion", "Lunar occasion · estimated date", "Fixed date", "Seasonal") and "View or adjust" for `adjustable` ones. The selected occasion panel shows timing (`timing.suggested_start`, `ads_per_week`, `tone`, `compressed` → "Less time than usual: the plan is shortened."), phases and hashtags, and the filled button "Plan this campaign". Owners see "Region and timezone" (select region; timezone text input defaulting to `Asia/Karachi`). The reminder box reads "Relevant occasions appear in your notifications within 14 days. Lunar dates remain estimates and can be adjusted."
- [ ] **Step 4:** Run `pnpm test:e2e occasions.spec.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `Add the occasion calendar screen`.

### Task 8: Full journey, responsive check and handoff

**Files:**
- Create: `client/tests/e2e/p2-journey.spec.ts`
- Modify: `README.md`, `docs/agent/PROGRESS.md`, `docs/agent/ALIGNMENT.md`, `design.md` (only if a new shared component pattern was added)

- [ ] **Step 1: Write the journey tests** (FR-031 vs FR-032 distinct journeys from the technical plan):
  - "a first-time member reaches G1 through the guided journey" — empty business → onboarding finish → desk → Create campaign (no history) → draft plan → review → approve.
  - "a returning member reaches G1 through fast launch from the calendar" — seeded history → `/occasions` → Plan this campaign → prefilled create → draft → approve.
  - "keyboard only" — the guided journey with `page.keyboard` only; every control reachable and the focus ring visible (`outline-color` `rgb(130, 87, 170)` via `getComputedStyle`).
- [ ] **Step 2:** Run the whole suite: `pnpm typecheck && pnpm lint && pnpm build && pnpm test:e2e`. Expected: all pass (or Clerk-dependent tests skipped with the known message when secrets are absent).
- [ ] **Step 3:** Screenshot `/desk`, `/campaigns/new`, `/campaigns/{id}`, `/campaigns/{id}/plan`, `/occasions` at 1440×900 and 390×844 with Playwright; compare against the prototype PNGs; fix layout defects found.
- [ ] **Step 4:** Record D46 (first drafted as D35) in `ALIGNMENT.md`: screens show Facebook Feed only, Desk metrics and performance chart wait for P5, product images wait for P3.1, job polling stands in for SSE in the UI until a later slice.
- [ ] **Step 5:** Update `PROGRESS.md`: fix the stale "Next actionable slice is P2" banner; split the P2 row into "P2 API" and "P2 screens" with this evidence; move the P1b bullet list back under its own row; add a dated evidence row naming the commands and pass counts. Update `README.md` with the new routes and what is still planned.
- [ ] **Step 6:** Commit `Document the P2 screens and record D35` (renumbered D46 at the merges with main).

---

## Owner input

- **Approve D46** (drafted as D35) (Facebook Feed only on screens, no Desk metrics until P5, polling instead of SSE in the UI for now).
- **To run the browser tests on this machine:** Playwright needs ports 3107–3109 free and `E2E_*` Clerk secrets (or `client/.env.local` with Clerk keys). Without them the new specs are skipped, as the identity specs already are.
