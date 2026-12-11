# P3-UI Implementation Plan: workspace shell, auth and onboarding refresh, and the generation module screens

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** proposed on 10 December 2026, awaiting the owner's approval. **Milestone:** P3 screens (the P3 API is done and verified on `main`, 9 December 2026). **Requirements:** FR-001–005 and FR-016–018 (visual refresh only), FR-040–077, FR-094, FR-120–122 (job and approval display). **Decision to record:** one new ALIGNMENT entry, "P3 screens and the shell refresh" (number assigned after Task 0's merge).

**Goal:** Give AdAura a finished, high-contrast workspace shell and refreshed sign-in and onboarding, then build the generation module screens (product images, fashion model, product fitting, Creative studio, Content review and G2) on top of the P3 API, so a member can take an approved plan to approved content in the browser.

**Architecture:** Same pattern as P2: server components read through `getAuthorizedApiClient()`; every write is a thin server action (`requireSession`, one API call, `apiError` mapping). The only browser-to-network call that is not a server action is the file upload `PUT` to the signed Storage URL returned by `POST /v1/assets/upload-intents`. Long work (model generation, fitting, generation sets, item actions, reviews) is followed with the existing `JobWatcher` polling `GET /v1/jobs/{id}`, then `router.refresh()`. The API decides stages, holds, charges, revisions, reviews and G2; the client never infers them.

**Tech Stack:** Next.js 16.4 App Router, React 19.3, TypeScript 5.9, `openapi-fetch` with the generated `src/server/api-schema.d.ts`, Clerk 7.10, Playwright 1.65 against the stub API. **No new dependencies**: icons are inline SVG in one module; styles stay plain CSS split into files.

**Spec:** [UI contract](../../agent/UI-CONTRACT.md) rows `01`, `02`, `04` (shell parts), `06a`, `06b`, `07`, `08` and the event table; [PRD](../../agent/PRD.md) FR-040–077; [design theme](../../../design.md); prototype screens `Adaura-Design-Prototype/screens/{01-authentication,02-onboarding,06a-fashion-model,06b-product-fitting,07-creative-studio,08-content-review,16-model-upload,17-fitting-inputs,18-sidebar-collapsed}.png`; P3 API on `main`: [P3 plan](2026-12-06-p3-creative.md), [P3.4 plan](2026-12-07-p3-4-studio-review-g2.md), ALIGNMENT D35–D44 on `main`.

## Where the project stands (audit, 10 December 2026)

| Module | UI state | API state |
| --- | --- | --- |
| Authentication, business selection (FR-001–005) | Built (`/sign-in`, `/sign-up`, `/select-business`, `auth-shell.tsx`) | Verified |
| Onboarding and Brand profile (FR-016–023) | Built (`/onboarding`, `/brand`, references) | Verified |
| Workspace shell | **Minimal**: plum sidebar with text links and "Soon" items, top bar with only Clerk switcher and avatar; no icons, no collapsed rail, no breadcrumb, no credits, no notifications | Usage, notifications, workspace endpoints exist |
| Campaign desk, brief, plan and G1, occasion calendar (P2) | Built on `feature/p2-ui`, 51 Playwright tests against the stub | Verified |
| **Generation module (P3): product images, model, fitting, studio, review, G2** | **Not started** — next module | Verified on `main` with fixture models |
| Publishing (P4), Performance (P5), Billing (P6) | Not started | Not started |

`feature/p2-ui` is 11 commits ahead of and 10 behind `origin/main`; the P3 API and its client types exist only on `main`. Both branches add an ALIGNMENT entry numbered **D35** with different meanings (P2 screen scope on the branch; model consent on `main`).

## Visual direction (applies to every task)

Keep the documented AdAura identity (plum, lilac, violet, Instrument Sans) and push it to a sharper, higher-contrast, modern product look:

- **Contrast floor:** body text ≥ 7:1 on its surface, secondary text ≥ 4.5:1, UI borders that carry meaning ≥ 3:1. `--muted` moves from `#625B69` to `#5A5361` on canvas (≥ 6.5:1); text on plum uses `#FFFFFF` and `#D9D1E3` only.
- **Surfaces:** canvas `#F6F5F3`, cards white with a 1 px `--line` border and a two-layer shadow `0 1px 2px rgb(30 24 38 / 6%), 0 8px 24px -12px rgb(30 24 38 / 18%)`; dark panels `--plum-panel #2B2436` for "the thing being decided" (inspector, generated result, G2 bar), exactly as the prototype does.
- **AI accent:** one gradient reserved for AI actions and AI-produced results: `--ai-gradient: linear-gradient(135deg, #8257AA 0%, #5B3B85 55%, #2B2436 100%)`, used on the "Generate" buttons' leading icon chip, progress bars and the active step of the campaign stepper. Nothing else uses it, so "this costs credits / this is AI" is recognisable at a glance.
- **Semantic colours with text, never alone:** success `#1F6B3A` on `#E6F4EA`, warning `#7A5413` on `#FBF1DC`, danger `#8A2E12` on `#FBE9E1`, info `--violet` on `#F3ECFB`.
- **Type scale:** page title `clamp(2rem, 3.4vw, 2.75rem)` / 650 / `-0.04em`; card title `1.25rem` / 650; body `0.9375rem`; label `0.875rem` / 600; meta `0.8125rem`. Scores use tabular numerals at `2rem` / 700.
- **Shape and motion:** radius 12 px cards, 10 px tiles, 8 px controls, 999 px chips. 150 ms ease-out on hover/press; skeleton shimmer for loading images; all motion off under `prefers-reduced-motion`.
- **Imagery:** generated and uploaded images sit on a neutral `#EFECEA` frame, `object-fit: contain` for fitting and review, `cover` for thumbnails, with a small label chip in the corner ("Generated model", "Variant 2", "Crop 1:1").

`design.md` is updated in Task 1 with these values and in Task 12 with the new screens.

## Global Constraints

- **Facebook Feed only (D1).** Aspect choices are the Feed-compatible ones the API accepts (`1:1`, `4:5`); never show Instagram or other placements.
- **Credits before clicks (D40).** Every billable button shows its price from `GET /v1/billing/quote?operation=…` (or the set's `retry_quote`) as "Costs N credits", sends `rate_version` (or `quote_token` for a set), and on `409 quote_changed` re-renders the new price with "The price changed. Check it and try again." On `affordable: false` the button is disabled with "Not enough credits" and a link "See your plan" to `/desk` (billing screen comes in P6).
- **Revisions:** campaign-level writes send `expected_revision`; item actions send the item's `expected_version`; fitting decisions and selection send `expected_revision`. A stale refusal shows the API message and a "Reload" link and keeps typed values.
- **Idempotency-Key** (hidden input, `newIdempotencyKey()` at render) on every POST that starts paid work: model generate, fitting, generation set, retry missing, every item action, review again, recommendation decision, G2 decision.
- **Roles:** render write controls only when the response's `can_edit` is true (creative input, sets) or the member has `edit_brand_and_drafts`; G2 approve needs the approval capability from `/v1/me`. Viewers see everything read-only, no disabled ghosts.
- **Product-only campaigns** (`presentation_mode: "product_only"`) never see the model and fitting steps; deep links to them redirect to `/campaigns/{id}/studio`.
- **Images** are shown only through `GET /v1/assets/{id}/view` (signed, short-lived URL fetched server-side per render); never store or log the URL.
- **Uploads:** JPEG or PNG, ≤ the `max_bytes` from the intent (10 MiB today). Validate type and size client-side for feedback only; the API decides.
- **Model consent (D35 on main):** uploading a model photo needs the checkbox "I confirm I have this person's permission to use their photo in advertising." bound to `statement_version` from `GET /v1/models/consent`.
- **Copy:** sentence case; button labels exactly as written in this plan.
- **Out of scope:** publishing (P4), performance (P5), billing screens (P6), SSE (keep job polling). The stepper shows "Publish" as an upcoming step without a link.

## Review Focus

1. **A double click on any "Generate…" button** must start one job and one charge. Test: Task 8 "a double submit starts one generation set".
2. **Changing the model or the primary product image after a fitting or set exists** must show that the fitting/selection was withdrawn (API `will_drop` / guide), not keep showing the old result as current. Test: Task 7 "changing the model withdraws the accepted fitting".
3. **A partial set** (fewer visuals than asked) must show the ready items, the missing slots as "Not generated", and "Generate the missing N" with its own price. Test: Task 8 "a partial set offers retry missing".
4. **G2 from a stale tab** after the selection changed elsewhere must be refused and must show the new selection. Test: Task 10 "approving an outdated selection shows the reload message".
5. **A Viewer deep-linking to studio or review** sees content and scores with no action controls and no error. Test: Tasks 8 and 10 Viewer tests.

---

## File structure

| Path | Responsibility |
| --- | --- |
| `client/src/app/globals.css` (modify) | Only `@import`s of the files below plus font face |
| `client/src/styles/tokens.css` (create) | Colour, type, radius, shadow, motion tokens from "Visual direction" |
| `client/src/styles/{base,shell,auth,campaign,creative}.css` (create) | Existing rules moved by area (base, shell, auth+onboarding, P2 screens) plus new generation styles |
| `client/src/features/ui/icons.tsx` (create) | `Icon` component, inline 20 px outline SVGs |
| `client/src/features/ui/{badge,stepper,image-tile,cost-button,empty-state,skeleton}.tsx` (create) | Shared primitives |
| `client/src/features/identity/{nav-drawer,sidebar,topbar,credits-meter,notifications-menu}.tsx` | Shell v2 |
| `client/src/features/identity/auth-shell.tsx`, `src/app/onboarding/page.tsx` (modify) | Refresh |
| `client/src/app/(workspace)/campaigns/[id]/layout.tsx` (create) | Campaign header + workflow stepper for all campaign sub-pages |
| `client/src/features/creative/*` (create) | Uploads, product images, model, fitting, studio, review, actions |
| `client/src/app/(workspace)/campaigns/[id]/{products,model,fitting,studio,review}/page.tsx` (create) | Generation screens |
| `client/src/features/shared/api-types.ts` (modify) | P3 schema aliases |
| `client/tests/e2e/support/stub-p3.mjs` (create), `stub-api.mjs` (modify) | In-memory P3 API |
| `client/tests/e2e/{shell,products,model-fitting,studio,content-review,p3-journey}.spec.ts` (create) | Browser acceptance |

---

### Task 0: Bring `main` in and branch

- [ ] **Step 1:** `git switch feature/p2-ui && git merge origin/main`. Resolve `docs/agent/ALIGNMENT.md` by keeping `main`'s D35–D44 and renumbering the branch's "P2 screens" entry to the next free number (D45); update its references in `PROGRESS.md` and the P2 plan. Resolve `PROGRESS.md` by keeping both evidence rows and `main`'s header paragraph, adding the P2 screens row.
- [ ] **Step 2:** From `client/`: `pnpm api:generate && pnpm api:check && pnpm typecheck && pnpm lint && pnpm build`, then `pnpm test:e2e`. Expected: all pass, 51 P2 tests still green.
- [ ] **Step 3:** Commit `Merge main (P3 API) into the P2 screens branch`; then `git switch -c feature/p3-ui`.

### Task 1: Design tokens, icons and primitives

**Files:** Create `src/styles/*.css`, `src/features/ui/*`. Modify `globals.css`, `design.md`. Test: all existing specs.

**Interfaces — Produces:**
- `Icon({ name, size = 20, label? }: { name: IconName; size?: number; label?: string })` — `aria-hidden` unless `label`. `IconName` = `"desk" | "campaign" | "studio" | "chart" | "calendar" | "brand" | "team" | "billing" | "bell" | "search" | "upload" | "sparkle" | "check" | "close" | "arrow-right" | "arrow-left" | "refresh" | "history" | "crop" | "type" | "eye" | "shield" | "collapse" | "expand" | "image" | "user"`.
- `Badge({ tone, children })`, `tone: "success" | "warning" | "danger" | "info" | "neutral"`.
- `Stepper({ steps, label })`, `steps: { key: string; title: string; href?: string; state: "done" | "current" | "upcoming" }[]` — `<ol aria-label={label}>`, current item `aria-current="step"`.
- `ImageTile({ src, alt, chip?, selected?, score?, ratio = "4 / 5", fit = "cover" })`.
- `CostButton({ credits, affordable, children, ...buttonProps })` — renders label + "Costs N credits" sub-line; disabled with "Not enough credits" when `!affordable`.
- `EmptyState({ icon, title, body, action? })`, `Skeleton({ ratio })`.

- [ ] **Step 1:** Move existing rules from `globals.css` into the area files unchanged; `globals.css` keeps the font face and imports. Run `pnpm test:e2e`. Expected: 51 pass (pure move).
- [ ] **Step 2:** Add `tokens.css` with the "Visual direction" values; replace hard-coded colours in the moved files with tokens (`#7d411d` → `var(--danger-ink)` etc.).
- [ ] **Step 3:** Add the primitives. Contrast check: in a Playwright helper, compute WCAG ratio of `getComputedStyle` color/background for `.status-badge`, `.muted`, `.nav-item`, `.inspector p`; assert ≥ 4.5. Add as `tests/e2e/contrast.spec.ts` "key text pairs meet 4.5:1".
- [ ] **Step 4:** Update `design.md` palette, type scale, AI accent and contrast floor sections.
- [ ] **Step 5:** `pnpm typecheck && pnpm lint && pnpm build && pnpm test:e2e`. Commit `Add design tokens, icons and UI primitives`.

### Task 2: Workspace shell v2

**Files:** Modify `(workspace)/layout.tsx`, `nav-drawer.tsx`. Create `sidebar.tsx`, `topbar.tsx`, `credits-meter.tsx`, `notifications-menu.tsx`. Test: `tests/e2e/shell.spec.ts`.

Layout (prototype `04-overview`, `18-sidebar-collapsed`): sidebar 248 px / rail 72 px. Top: wordmark + collapse toggle (`aria-label="Collapse navigation"` / `"Expand navigation"`); business card (Clerk `OrganizationSwitcher` styled as the card). Section **Workspace**: Campaign desk (`desk`), Creative studio (`studio`, links to the most recent campaign in `content_review`/`creative_input`, else hidden), Occasion calendar (`calendar`). Section **Manage**: Brand profile (`brand`), Accounts & team (`team`, links to `/desk#team` until P4), Billing & plan (`billing`, shows "Soon" chip, not a link). Bottom: credits meter, then the member (Clerk `UserButton` + name + role badge). Top bar: breadcrumb (`Business › Page`, with campaign name on campaign pages), notifications bell with unread count.

**Interfaces — Produces:** `Sidebar({ collapsed, usage, role })`; `CreditsMeter({ usage }: { usage: UsageOut })` — "Generation credits", `monthly_credits + top_up_credits` "left", bar of monthly remaining; `NotificationsMenu({ items })` from `GET /v1/notifications`, mark-read server action `markNotificationRead(id)` calling `PATCH /v1/notifications/{id}`; `Breadcrumbs({ trail: { label: string; href?: string }[] })`. Collapsed state persists in cookie `adaura_nav=collapsed` (display preference only), read in the layout so there is no flash.

- [ ] **Step 1:** Write `shell.spec.ts`: "collapsing keeps accessible names" (collapse, every nav link has an accessible name, reload, still collapsed); "drawer moves focus in and returns it" (390 px, open → focus on first link, Escape → focus on menu button; fixes the P1a deferred minor); "credits meter shows the sandbox balance" (stub usage 20 → text "20 left"); "unread notification can be marked read". Run; expect FAIL.
- [ ] **Step 2:** Stub: `/v1/billing/usage`, `/v1/notifications` (2 items, 1 unread) and `PATCH` in `stub-api.mjs`.
- [ ] **Step 3:** Implement components; remove the `upcoming` array and "Ad accounts" box.
- [ ] **Step 4:** Run `shell.spec.ts` and the full suite; screenshot 1440×900 expanded, 1440×900 collapsed, 390×844 drawer and compare with `04-overview`/`18-sidebar-collapsed`. Commit `Add the workspace shell with rail, breadcrumb, credits and notifications`.

### Task 3: Sign-in, sign-up, business setup and onboarding refresh

**Files:** Modify `auth-shell.tsx`, `clerk-appearance.ts`, `styles/auth.css`, `src/app/onboarding/page.tsx`, `features/brand/brand-form.tsx` (wizard presentation only). Test: `identity.spec.ts`, `brand.spec.ts` unchanged plus visual check.

Changes (behaviour and copy unchanged unless stated): editorial panel gets the AI gradient overlay, a floating "Awaiting your approval" product card (existing `auth-preview`) restyled to the new card shadow, and points with `check` icons; form column 26 rem, 48 px inputs and primary button, visible password-rule hint under the password field. Onboarding: left outline becomes a vertical stepper (`Stepper`) with step descriptions, the sheet becomes a white card with a sticky footer holding Back / "Skip for now" / "Save and continue", and a right-hand live "Brand preview" card (name, colours as swatches, tone chips, language, budget) that updates from the form state on the client.

- [ ] **Step 1:** Implement; keep every existing test selector (labels, button names).
- [ ] **Step 2:** `pnpm test:e2e identity.spec.ts brand.spec.ts references.spec.ts` — Expected: same pass counts as Task 0. Screenshots 1440×900 and 390×844 of sign-in, sign-up, email code, business setup, each onboarding step.
- [ ] **Step 3:** Commit `Refresh sign-in, business setup and onboarding`.

### Task 4: Campaign workflow layout, stepper and P3 stub

**Files:** Create `(workspace)/campaigns/[id]/layout.tsx`, `features/creative/steps.ts`, `tests/e2e/support/stub-p3.mjs`. Modify `stub-api.mjs`, `stub-p2.mjs` (stage list adds `generating`, `content_review`, `content_approved`), `api-types.ts`, `features/campaigns/stages.ts`, `campaign-inspector.tsx`.

**Interfaces — Produces:**
- `workflowSteps(campaign: CampaignDetail, path: string): StepperStep[]` — on-model: Brief & plan (`/campaigns/{id}`), Product images (`/products`), Fashion model (`/model`), Product fitting (`/fitting`), Creative studio (`/studio`), Content review (`/review`), Publish (no href). Product-only drops model and fitting. A step is `done` when the API guide marks its stage done (fitting done = an accepted fitting exists), `current` for the page shown, later steps get an `href` only if the API guide says they are reachable.
- `nextHref(campaign): string` — used by the Desk inspector's next-action button for stages `creative_input` → `/products` (or `/model`/`/fitting` per missing input), `generating` → `/studio`, `content_review` → `/review`, `content_approved` → `/review`.
- `api-types.ts` aliases: `CreativeInputOut, AssetOut, UploadIntentOut, ModelOut, ModelsResponse, FittingOut, FittingsOut, SetOut, SetDetailOut, ItemOut, CopyOut, VersionOut, ItemHistoryOut, ContentHistoryOut, ReviewOut, ReviewListOut, RecommendationOut, SelectionOut, QuoteOut, SetQuoteOut, UsageOut, NotificationOut`.
- Stub controls: `POST /__stub/p3-reset` (`{ mode?: "on_model" | "product_only", stage?: string, role?: "owner" | "editor" | "viewer", credits?: number }`), `POST /__stub/fail-next` (`{ kind: "model" | "fitting" | "visual" | "copy" | "review" }`), `POST /__stub/partial-next-set` (`{ visuals: number }`), `POST /__stub/change-selection-elsewhere`, `POST /__stub/change-price`. Uploads: `upload-intents` returns `upload.url` pointing at `http://localhost:8109/__stub/storage/{asset_id}` which accepts the `PUT`. Images served from `tests/e2e/fixtures/images/*.png` (create 6 small fictional fixtures: 2 products, 1 model, 1 fitting, 4 variants reuse product/model crops).
- The stub applies, matching the API: stages from `guide.py` on `main`; quotes for the operations `GET /v1/billing/quote` accepts on `main` (`model.generate`, `fitting.generate`, `creative.item_regenerate`, `creative.copy_regenerate`, `creative.item_edit`) plus the set quote, with the sandbox numbers copied from `main`'s rate card (placeholders, so tests assert the label shape "Costs N credits", not a specific N), review free; credits deducted on success only; sets `complete` ≥ 3 visuals and 2 copy, `partial` otherwise; G2 fingerprint = sha256 of `visual_version_id + copy_version_id`; selection change withdraws G2.

- [ ] **Step 1:** Write the stub and layout; campaign brief and plan pages render inside the new layout (header: campaign name, status badge, `Stepper`).
- [ ] **Step 2:** Update `campaign-brief.spec.ts` and `plan-approval.spec.ts` only where the stepper now replaces `guide-steps`; add "a product-only campaign shows no model or fitting step". Run full suite; expect pass.
- [ ] **Step 3:** Commit `Add the campaign workflow layout, stepper and P3 stub`.

### Task 5: Uploads and product images (FR-040)

**Route:** `/campaigns/[id]/products` · prototype `05-campaign-brief` (product block), `17-fitting-inputs`.

**Files:** Create `features/creative/{upload-drop,product-images,actions}.tsx|ts`, the page. Test: `products.spec.ts`.

**Interfaces — Produces:**
- Server actions: `createUploadIntent(kind: "product" | "model_photo", contentType: string, byteSize: number): Promise<{ assetId; url; headers; maxBytes } | ActionState>`; `completeUpload(assetId): Promise<ActionState>`; `saveCreativeInput(campaignId, prev, form)` sending `{ asset_ids, primary_asset_id, expected_revision }`.
- `<UploadDrop kind maxFiles onUploaded={(assetId) => void} />` — drag-and-drop zone + "Choose images" button, per-file row with progress (`XMLHttpRequest` upload progress), states Uploading / Checking / Ready / Rejected with the API `failure_message`, keyboard operable.

Screen: left card "Product images" — grid of up to `max_images` (5) tiles, radio "Main image" per tile (`primary_asset_id`), Remove; drop zone below with "JPG or PNG · up to 10 MB" and the tip "Use a clear product photo or flat lay. Fabric, shape, colour and embroidery should be easy to see." Right dark panel "What happens next": on-model → "Choose a fashion model, then fit your product"; product-only → "Generate visuals and copy from your main image". Footer: "Back to plan" / primary "Save images and continue" → next step.

- [ ] **Step 1:** Tests: "uploading two images and choosing the main one saves both"; "a PDF is refused before upload with 'Use a JPG or PNG image.'"; "a sixth image is refused"; "the background check failure shows the API reason"; "a viewer sees the images and no upload zone". Run; FAIL.
- [ ] **Step 2:** Implement. Run spec; PASS. Commit `Add product image uploads to the campaign`.

### Task 6: Fashion model (FR-042, D35 on main)

**Route:** `/campaigns/[id]/model` · prototype `06a-fashion-model`, `16-model-upload`.

**Files:** `features/creative/{model-source,model-library,model-actions}.tsx|ts`, the page. Test: `model-fitting.spec.ts` (model part).

Screen: left card "Model source" with two option cards (radio group): "Upload your own model" (upload `model_photo` + display name + consent checkbox) and "Generate with AI" (Display name, Appearance free text, Pose select `standing_front` "Standing · front view" / `standing_three_quarter` "Standing · three-quarter view", Model direction textarea, `CostButton` "Generate model"). Below it "Your models" library: tiles from `GET /v1/models` with status badge (Generating / Ready / Failed with reason), "Archive". Right dark panel: the selected model large (`contain`), badge "Model selected", line "Your campaign garment is applied in the next step.", and the next-step card. Footer: "Back to product images" / "Continue to product fitting" (enabled only when the campaign has a usable selected model).

Actions: `generateModel` (POST `/v1/models/generate`, then `JobWatcher` on `job_id`), `uploadModel` (POST `/v1/models/upload` with `consent: { statement_version, confirmed: true }`), `selectModel(campaignId, modelId)` (PUT `/v1/campaigns/{id}/model` with `expected_revision`), `archiveModel`.

- [ ] **Step 1:** Tests: "generating a model shows progress then the model"; "a failed generation shows the reason and 'Try again'"; "upload without consent is blocked with the consent message"; "selecting a model enables Continue"; "deep link on a product-only campaign goes to studio". FAIL → implement → PASS.
- [ ] **Step 2:** Commit `Add the fashion model step`.

### Task 7: Product fitting (FR-040–042)

**Route:** `/campaigns/[id]/fitting` · prototype `06b-product-fitting`, `17-fitting-inputs`.

Screen: left card "Fitting inputs" — Selected model (thumb, name, source, "Change model" link), Fashion product (main image from creative input, "Change product images" link), `CostButton` "Generate fitting". Right dark panel "Fitting preview": latest fitting result (`contain`), status badge (Generating / Ready for review / Accepted / Rejected / Failed), checklist "Check the fit before continuing": "Garment colour and silhouette", "Embroidery and fabric detail", "Placement and natural proportions"; buttons "Accept this fitting" and "Reject"; earlier fittings as a thumbnail strip. Footer: "Back to model" / "Use fitting and continue" (enabled when a fitting is accepted).

Actions: `requestFitting(campaignId)` with `rate_version`; `decideFitting(campaignId, fittingId, decision, expectedRevision)`.

- [ ] **Step 1:** Tests: "generate, accept and continue to studio"; "a rejected fitting can be generated again"; "changing the model withdraws the accepted fitting" (accept, go to model, select another, back → no accepted fitting, Continue disabled, notice "Your model changed, so the earlier fitting no longer applies."); "not enough credits disables Generate fitting". FAIL → implement → PASS.
- [ ] **Step 2:** Commit `Add the product fitting step`.

### Task 8: Creative studio — generation set (FR-041, FR-043–047, FR-050–061)

**Route:** `/campaigns/[id]/studio` · prototype `07-creative-studio`.

**Files:** `features/creative/{generate-form,set-view,visual-grid,copy-panel,studio-actions}.tsx|ts`, the page. Test: `studio.spec.ts`.

Screen when no set: banner with inputs used (accepted fitting or main image), card "Create your ad set": treatment segmented control (Lifestyle / Studio / Promotional → `scene`), "Number of visuals" 3–5 stepper, tone chips (multi, from the brand's tones), `CostButton` "Generate visuals and copy" with the set quote. When a set exists: top banner "Product fitting selected · version N · Review fitting" (on-model) or "Main product image · Change"; left card "Visual direction" with tabs per treatment present, aspect toggle (1:1 / 4:5, shows crops if any), grid of variant `ImageTile`s with slot label, score chip "8 / 10" from `item.review.score` once reviewed, selected tick; a large preview of the focused variant; missing slots as dashed tiles "Not generated" with `SetDetailOut.retry_quote` → `CostButton` "Generate the missing N". Right dark panel "Ad copy & caption": version tabs per copy item ("Text 1", "Text 2", "Text 3"), fields Headline, Primary text, Description (collapsed), Hashtags, Call to action, language chip from `language`, character counts. Bottom of right panel: "Save selection" (PUT selection with the focused visual and copy) and primary "Review selected content" → `/review`. Progress: while `status` is `queued`/`running`, a `JobWatcher` plus per-slot skeletons that fill in on refresh.

- [ ] **Step 1:** Tests: "generating a set shows 3 visuals and 3 texts"; "a double submit starts one generation set" (two clicks, stub counts 1 set and 1 charge); "a partial set offers retry missing"; "selecting a visual and a text and saving shows them as selected"; "a viewer sees the set and no generate or edit controls"; "a changed price asks to check again". FAIL → implement → PASS.
- [ ] **Step 2:** Commit `Add the Creative studio generation set`.

### Task 9: Studio item actions and history (FR-048, FR-049, FR-062–065, FR-094)

**Files:** `features/creative/{item-actions,history-drawer,text-editor}.tsx`, extend `studio-actions.ts`. Test: `studio.spec.ts` (actions part).

Per visual tile: menu "More actions" → "Make a new version" (regenerate, `CostButton`), "Change with an instruction" (textarea, max 300 chars, `CostButton`), "Crop" (aspect 1:1 or 4:5, focus point by clicking the image → `focus_x/focus_y` 0–1), "Add an overlay" (kind `price` / `discount` / `text` with `percent` or `text`; free), "History". Per text: "Edit text" (inline fields → `EditRequest`, free), "Rewrite" with optional tone (`CostButton`), "History". History drawer: versions newest first with who/what/when and "Restore this version" (RestoreRequest). Any running action shows "Working on it…" on that item only and blocks its other actions (D43: one running action per item). `will_drop` from `ItemOut` is shown before the click: "This will withdraw: content approval."

- [ ] **Step 1:** Tests: "an instruction edit creates version 2 and keeps version 1 in history"; "restoring version 1 makes it current"; "a manual text edit saves without a charge"; "a second action on a busy item is refused with the API message"; "editing the selected visual warns that approval will be withdrawn". FAIL → implement → PASS.
- [ ] **Step 2:** Commit `Add studio item actions and version history`.

### Task 10: Content review and G2 (FR-066–077, FR-122)

**Route:** `/campaigns/[id]/review` · prototype `08-content-review`.

**Files:** `features/creative/{review-view,review-card,g2-bar,review-actions}.tsx|ts`, the page. Test: `content-review.spec.ts`.

Screen: left card "Selected visual" (large `contain` preview with aspect chip), "Visual quality" score `N / 10` + explanation, "One improvement" card from `recommendation` with "Accept suggestion" (`CostButton` when the operation is billable) and "Keep original". Right column: "Selected copy" (headline, primary text, hashtag chips, CTA, language chip, its score and recommendation card, link "Edit in Creative studio"), then "Pre-check summary": circular overall score, rows "Brand consistency", "Format suitability", "Policy pre-check" each with a `Badge` and the findings text from `brand_findings`, `channel_findings`, `policy_checklist`/`policy_label`; review status rows for Pending / Failed with `retry_at` ("Review again" button). Amber note "Before you approve: Check product accuracy and claims. Scores support your review; they do not guarantee quality or platform approval." Dark G2 bar: checkbox "I've reviewed the visual and copy." with sub-line "This approves the content selection. Publishing is set up in the next step.", buttons "Back to studio" and primary "Approve content" (enabled when the box is ticked and `selection.ready_for_approval`; otherwise lists `selection.blockers`). Approve posts `DecisionBody { gate: "g2", target_version: selection.revision, fingerprint: selection.fingerprint, decision: "approved" }`; "Ask for changes" posts `rejected` with feedback. After approval: success banner "Content approved" and stage `content_approved`; publishing step stays without a link.

- [ ] **Step 1:** Tests: "approve the selected pair"; "approving an outdated selection shows the reload message" (stub `change-selection-elsewhere` between load and click); "accepting a recommendation creates a revised version that is reviewed again"; "a failed review shows Review again"; "nothing selected lists the blockers and keeps Approve disabled"; "a viewer sees the review with no approve bar". FAIL → implement → PASS.
- [ ] **Step 2:** Commit `Add content review and G2 approval`.

### Task 11: Desk integration and the P3 journey

**Files:** Modify `campaign-inspector.tsx`, `campaign-table.tsx`, `desk/page.tsx`. Create `p3-journey.spec.ts`.

Inspector next-action button uses `nextHref` with labels: "Add product images", "Choose a model", "Fit your product", "Open Creative studio", "Review selected content", "View approved content". Desk card "Background work" lists running jobs of the business (from campaigns' latest job fields) with links.

- [ ] **Step 1:** `p3-journey.spec.ts`: "on-model: approved plan → product images → model → fitting → set → selection → G2"; "product-only: approved plan → product images → set → G2"; "keyboard-only run of the product-only journey"; "reload at every step keeps the stage". Run full suite; Expected: all pass.
- [ ] **Step 2:** Commit `Link the Desk to the generation steps and add the P3 journey`.

### Task 12: Visual QA, docs and handoff

- [ ] **Step 1:** Screenshots at 1280×800, 1440×900, 1600×1000 (expanded and collapsed) and 390×844 for: shell, sign-in, onboarding step 2, products, model, fitting, studio, review. Compare side by side with the prototype PNGs; fix differences that are not D1 or API-driven. Run `contrast.spec.ts` on every new screen.
- [ ] **Step 2:** Update `README.md` (status: P3 screens implemented at fixture level; new routes), `docs/agent/PROGRESS.md` (P3 screens row with the commands and counts; next action "run the screens against the real API; then P4 plan"), `design.md` (shell rail, stepper, AI accent, image tiles, review layout), `docs/agent/UI-CONTRACT.md` (note: stepper inserts "Product images" before the model step; Publish unlinked until P4), and the new ALIGNMENT entry recording: shell layout and nav items, AI accent rule, contrast floor, the "Product images" step, and that billing nav stays "Soon" until P6.
- [ ] **Step 3:** From `client/`: `pnpm typecheck && pnpm lint && pnpm build && pnpm test:e2e`. Expected: all pass; record counts in PROGRESS.
- [ ] **Step 4:** Commit `Record P3 screens evidence and update the design theme`.
