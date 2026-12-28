# AdAura frontend migration

Place this checklist in the repository root beside client/, api/ and AdAura-Prototype-Reference/. Use this order in place of the earlier frontend handoff. The prototype is read-only. Task IDs are for this checklist only.

## Instructions for Claude Code

Work on one checkbox per request. Inspect the current Git diff first and preserve unrelated work. Read the applicable repository instructions, README.md, design.md and relevant docs/agent files, including UI-CONTRACT.md, ALIGNMENT.md and REQUIREMENTS-TRACEABILITY.md. Check the current code before relying on this plan. Keep existing backend milestones separate.

- Use AdAura-Prototype-Reference/ for visuals. Use the actual server contracts and approved business rules for behavior. Flag conflicts with the older Adaura-Design-Prototype/ or design.md. Never silently drop unsupported inputs.
- Keep the existing Next.js client, TypeScript, Tailwind, shadcn/Radix, Clerk, typed API client and server actions. Audit components/ui, components/ds and features before creating components. Prefer composition over duplicate variants. Do not copy prototype scripts, local storage, fake auth or demo data into production.
- Preserve connected behavior while restyling. Keep fixtures isolated in tests or the component showcase. Do not modify api/, generated types, infrastructure, the prototype or AGENTS.md in this track. Report required contract changes separately. No real invitations, commercial transactions, paid generation, ads, commits, pushes or deployment.
- For implementation tasks update the relevant root README and frontend progress notes per repo rules. Keep shared design decisions in design.md. Record the task ID, files changed, tests passed/failed/skipped, evidence paths, blockers and next ID in the log below. Do not mark an item accepted until I approve it. Stop after one item.

## Phase 0 – Read-only audit

- [x] 0.1 Compare the reference with the actual routes, existing components and tests. Produce a reuse / restyle / build inventory. Map each screen to its feature directory, API operations, FRs and connected / mixed / preview status. Identify hardcoded demo data, stale theme values, missing controls and conflicts. Check runtime versions and test prerequisites. Return findings in chat only. No changes or installations.

## Phase 1 – Foundations and preview environment

- [x] 1.1 Record the approved audit and baseline. Use the current manifests and lockfile. Run safe baseline checks and save pre-change screenshots. Record existing failures separately. Document which reference is current in design.md.
- [x] 1.2 Map pages/palette.css and pages/theme.html to semantic variables in client/src/app/globals.css. Use Onyx #16161A, Rusty Spice #B83D12, Crimson Carrot #F2500F, Seashell #FFF2EB, Bright Snow #F6F6F7 and White #FFFFFF. Preserve compatibility for unmigrated screens. Verify focus and text contrast.
- [x] 1.3 Define Geist text, Instrument Serif italic accents, Urdu fallback, spacing, radii, borders, elevation, content widths and reduced motion. Match prototype measurements. Test long labels and headings.
- [x] 1.4 Set up an isolated component showcase before building the library. Reuse existing tooling if available. Prefer Storybook if compatible with the installed stack, otherwise use a development-only preview. Keep test fixtures outside production. Show color, typography and spacing samples first.

## Phase 2 – Primitive components

- [x] 2.1 Implement Twin A from pages/twin.css and twin.js. Default to the icon, reveal the wordmark on hover or keyboard focus. Include the loading animation, accessible name and reduced-motion version.
- [x] 2.2 Standardize buttons, links and icon buttons. Show primary, secondary, ghost, destructive, busy, disabled and focus variants.
- [x] 2.3 Standardize fields, labels, help, inline errors, textareas, password controls, search, URL, numeric, currency and date inputs.
- [x] 2.4 Standardize selects, comboboxes, checkboxes, radio groups, selectable cards, switches and tabs. Check keyboard and disabled states.
- [x] 2.5 Standardize badges, avatars, tooltips, menus, dialogs, sheets and confirmations. Check Escape, initial focus and focus restoration.

## Phase 3 – Layout and data components

- [x] 3.1 Create reusable container, header, breadcrumbs, section heading, two- and three-column layouts and sticky action panel. Test edge alignment at 1024, 1366 and 1440 px.
- [x] 3.2 Prepare navigation components for sidebar, organization switcher, user menu and credit display. Keep real Clerk and organization logic intact.
- [x] 3.3 Build the shared campaign stepper and stage header. Derive active, completed and locked states from existing workflow helpers. Handle skipped model and fitting stages.
- [x] 3.4 Standardize cards, metrics, tables, filter bars, pagination and chart wrappers using existing primitives and Recharts. Distinguish unavailable, estimated and zero values.

## Phase 4 – Feedback and component approval

- [x] 4.1 Match pages/states.html. Add skeleton, empty, success, warning, error, retry, offline, permission, session, read-only and insufficient-credit states. Use small inline feedback where appropriate.
- [x] 4.2 Prepare job UI for queued, running, slow, partial, failed, retrying and completed states. Show determinate progress only when actual progress is provided. Test transitions with fixtures.
- [x] 4.3 Present the component showcase. Verify spacing, keyboard navigation, loading, long content, contrast and reduced motion. List components reused, customized and created. Stop for design approval before any page migration.

## Screen delivery rule for phases 5–9

Work on one screen at a time. For each item first complete pass V, then stop for visual approval. After approval complete pass I, verify and stop. Record both passes separately. A screen is complete after both passes are accepted.

- V — Compare the reference and existing app at the same viewport and state. Build with approved components. Keep existing live calls working. Create specialized components only when a real screen requires them. Provide side-by-side screenshots, a preview URL and outstanding differences.
- I — Check the current OpenAPI schema, actual handlers, permissions and server actions. Wire supported missing behavior. For already connected screens verify persistence and regression behavior. For public pages verify navigation and interactions. Test refresh, validation, loading, errors and authorization where applicable. Preserve version checks and idempotency. Report missing contracts without faking success.

All prototype page filenames below are relative to AdAura-Prototype-Reference/pages/ unless stated otherwise.

## Phase 5 – Public site and account entry

- [x] 5.1 Landing page – ../index.html, ../landing.css and ../landing.js. Preserve the hero, navigation, selected feature layout, gallery, interactive canvas and pricing. Verify all links and keep /desk protected. Do not expose design switchers.
- [x] 5.2 Full-page sign-in – sign-in.html. Restyle Clerk, retain real redirects and pending session handling.
- [x] 5.3 Sign-up and recovery – verify configured Clerk flows, errors and return URLs.
- [x] 5.4 Business selection – preserve organization and membership handling.
- [x] 5.5 Onboarding – onboarding.html. Map each field, test resume and completion, and show the branded workspace loader. Keep marketing role choices separate from access permissions.

## Phase 6 – Workspace and business

- [x] 6.1 Connect the shared workspace shell in the existing workspace layout. Verify business switching, read-only banners, profile navigation and deep links.
- [x] 6.2 Marketing dashboard – overview.html. Reuse /desk loaders. Check getting started, completed setup and empty workspace.
- [x] 6.3 Brand profile – brand.html. Verify all tabs, brand preview, competitor references, saved versions and stale edits.
- [x] 6.4 Business settings – business.html. Preserve tenant boundaries, persistence and permissions.
- [x] 6.5 Team – team.html. Verify roles, pending invitations and removed members with test fixtures.

## Phase 7 – Campaign management and plan approval

- [x] 7.1 Campaign list – campaigns.html. Reuse existing desk table and next-step helpers. Verify filtering, empty results, prefill and resume.
- [x] 7.2 New campaign – new-campaign.html. Build one reusable brief form with a live summary. Distinguish campaign creation fields from planning hints. Confirm Lifestyle support before saving it.
- [x] 7.3 Existing campaign – brief.html. Reuse the same form. Respect editable fields and revision checks. Retry a failed plan request without creating another draft.
- [x] 7.4 Job integration – inspect job-watcher.tsx and /v1/events. Keep polling fallback. Verify authenticated progress, reconnect, cleanup, timeouts, business switching and duplicate events. Retain polling if secure streaming is blocked.
- [ ] 7.5 Strategic plan – plan.html. Verify phase dates, budget totals, versions, edits, change requests and explicit G1 approval. Test stale approval and locked deep links.

## Phase 8 – Studio and content approval

- [ ] 8.1 Product images – product.html. Implement upload intent, transfer, completion, primary image and persisted selection. Test invalid uploads and retries.
- [ ] 8.2 Models – model.html. Verify selection, consent, creation and the product-only bypass.
- [ ] 8.3 Fitting – fitting.html. Verify requests, progress, rejection, retry and approval.
- [ ] 8.4 Image studio – product.html and ads.html. Implement supported backgrounds, quote, generation, partial results, retry and selection. Omit camera angles and Meta size controls.
- [ ] 8.5 Editor – verify crop, overlays, regeneration, restore and version history. Check that stale approval is handled after editing.
- [ ] 8.6 Ad copy – ads.html. Keep manual and generated text separate from image generation. Confirm support for intent, variants, hashtags, CTA and link fields. Test RTL and saved selection. Never regenerate images implicitly.
- [ ] 8.7 Review – review.html. Verify three-column layout, score scale, recommendations, selected content and explicit G2 approval. Query parameters must never authorize approval. Check that approval does not publish.

## Phase 9 – Supported calendar and billing features

- [ ] 9.1 Calendar – calendar.html. Implement only supported occasions, estimated dates, custom entries and overrides. Test month boundaries and plan handoff.
- [ ] 9.2 Billing – billing.html. Verify API-backed plans, credits, usage, restricted access and Paddle sandbox states. Resolve Pro versus Scale from current product data.
- [ ] 9.3 Inventory deferred work. Leave incomplete notifications, Meta connections, publication, social post scheduling, optimization and performance untouched. Record contract gaps and current preview status.

## Phase 10 – Final verification

- [ ] 10.1 Run the on-model and product-only journeys from login through content approval. Verify tenant switching, role restrictions, read-only billing, stale revisions, locked stages and interrupted jobs.
- [ ] 10.2 Compare final layouts at 1024, 1366, 1440 and 1920 px. Check public screens at 390 px. Verify keyboard operation, focus, long text and motion preferences.
- [ ] 10.3 Run the full safe test suite and production build. Summarize working, simulated, blocked and deferred features, remaining defects and evidence. Do not deploy.

## Verification commands

Start the reference from AdAura-Prototype-Reference/ with `node preview.cjs` and use http://127.0.0.1:8766/. Start the real app separately from client/ with `pnpm dev`. Verify the current manifests first. The reviewed archive specified Node 24 and pnpm 11.25.0.

From client/ run `pnpm install --frozen-lockfile` only when needed after task 0.1. Use `pnpm api:check`, `pnpm lint`, `pnpm typecheck` and focused Playwright specs for affected behavior. Run `pnpm build` at phase boundaries and `pnpm test:e2e` for final regression. Inspect Playwright configuration first. Use designated test services only. Separate fixture results, integration evidence and skipped tests. Do not print secrets or store sensitive screenshots.

## Session log

| Task / pass | Status | Files and FRs | Checks and evidence | Blocker or next action |
|---|---|---|---|---|
| 0.1 | Done (owner, 28 Dec) | | Not run in this log | |
| 1.1 | Approved (owner, 28 Dec) | `design.md` names the current reference. Baseline screenshots only | `api:check` and lint pass; `typecheck` and `build` already failed before any change (`components/brand/twin-logo.tsx` imports a missing `./twin-a`). `client/test-results/frontend/1.1/` | Task 2.1 supplies `twin-a` or the file is removed |
| 1.2 | Approved (owner, 28 Dec) | `globals.css`, `ui/{button,badge,card,input,select,textarea}`, `ds/table`, `app/sunny`, `auth-shell` | Contrast measured (values in `design.md`) | |
| 1.3 | Approved (owner, 28 Dec) | `layout.tsx`, `globals.css` | Fonts load at 1024, 1366, 1440 and 390 px with no sideways scroll; reduced motion holds | |
| 1.4 | Approved (owner, 28 Dec) | `client/src/app/dev/components/page.tsx` (no new dependency) | 200 in development, 404 in production. `client/test-results/frontend/1.4/` | Next: 2.1 |
| 2.1 | Approved (owner, 28 Dec) | `components/brand/{twin-a,twin-paths,twin-loader,twin-logo}`, `globals.css` | Morph, accessible name checked in Chrome. Not yet placed in the app header (6.1) | |
| 2.2 | Approved (owner, 28 Dec) | `ui/button` | Samples at 390, 1024, 1440 | |
| 2.3 | Approved (owner, 28 Dec) | `field-control` in `globals.css`, `ui/{input,textarea,select,input-group,label}`, `app/{form,inputs}` | Password toggle; error state; aligned rows | |
| 2.4 | Approved (owner, 28 Dec) | `ui/{checkbox,radio-group,switch,tabs,select}`, `app/form` ChoiceGroup | Tab arrow keys, choice card selection, disabled states | |
| 2.5 | Approved (owner, 28 Dec) | `ui/{badge,avatar,dialog,dropdown-menu,sheet}`, `app/confirm-dialog` | Escape, initial focus and focus restoration for dialog, sheet, confirmation and menu | Lint, `tsc`, `api:check`, full build pass. Signed-in browser tests not run. Next: 3.1 |
| 3.1 | Approved (owner, 28 Dec) | `components/app/{layout,page}` | Samples at 390, 1024, 1366, 1440; left and right edges measured | |
| 3.2 | Approved (owner, 28 Dec) | `components/app/nav` | Samples only; the live shell is unchanged until 6.1 | |
| 3.3 | Approved (owner, 28 Dec) | `components/app/{stepper,sunny}`, `creative-steps`, `campaign-header`, `dev/components` | Sample checked. States come from the API guide (done, current, upcoming); later steps are not links. Model and fitting stay skipped for product only | Campaign screens not seen signed in |
| 3.4 | Approved (owner, 28 Dec) | `components/app/{data,chart-card,surface}`, `ds/{card,stat,table}` | Samples; zero, estimated, unavailable and empty states. Lint, `tsc`, `api:check`, build pass | Next: 4.1 |
| 4.1 | Approved (owner, 28 Dec) | `components/app/{state-panel,offline-notice,page}`, `brand/twin-loader` | Samples at 390 and 1440; offline banner shows and clears; lint and `tsc` pass | Screens adopt them in phases 5–9 |
| 4.2 | Approved (owner, 28 Dec) | `components/app/task-progress`, `features/shared/job-watcher` | Fixtures step through all eight states; lint and `tsc` pass. The live watcher also shows queued and retrying now | Watcher not run against the API |
| 4.3 | Approved (owner, 28 Dec) | `dev/components`, `ui/tabs` | 138 tab stops with a name and focus mark (one missing mark fixed), no low-contrast text on light surfaces, nothing animating under reduced motion, lint, `tsc`, `api:check`, build | Stop: no page migration before approval |
| 5.1 pass V | Approved (owner, 28 Dec) | `features/landing/`, `app/page.tsx`, `public/landing/` | Side by side with the prototype at 1440 and 390; menus, tabs, panels, canvas, viewer, FAQ, links and keyboard checked in Chrome; lint, `tsc`, build pass | Pass I |
| 5.1 pass I | Done (public page, no API calls of its own) | `features/landing/` | Production build in Chrome: all 10 visible sign-in and sign-up links land on their page (5 more sit in closed panels), in-page links resolve, menus, tabs (arrows, Home, End), panels, canvas, viewer, FAQ and phone menu work, `/desk` redirects signed out | Next: 5.2 |
| 5.2 pass V | Approved (owner, 28 Dec) | `features/identity/{account-shell,campaign-showcase}`, `app/sign-in`, `proxy.ts` | Side by side with the prototype at 1440 and 390; slides, email validation, focus marks, sign-up link and signed-out `/desk` redirect checked in Chrome; `sign-in.spec` passes; lint, `tsc`, build pass | Pass I |
| 5.2 pass I | Done | `app/sign-in`, `proxy.ts` | With the test user in Chrome: a wrong code is refused, the right one reaches `/desk`, the session survives reloads (also after 70 s), signed-in `/` and `/sign-in` go to `/desk`, and `identity.spec` FR-002 passes. The API was a stub. First run failed because the computer clock was 157 s fast; fixed by the owner | Next: 5.3 |
| 5.3 pass V | Approved (owner, 28 Dec) | `app/sign-up`, `features/identity/` | Chrome with a temporary `+clerk_test` account, since deleted: weak and taken email, wrong code and wrong password refused; sign-up lands on business selection; password recovery works; a return address inside the app is honoured and an outside one ignored; lint, `tsc`, build pass | Pass I |
| 5.3 pass I | Done | `app/sign-up` | `identity.spec` FR-001 and `sign-in.spec` pass; keyboard focus marks on every control; a refresh during email verification stays on that step; the pass V flow checks stand. Google sign-up not tested | Next: 5.4 |
| 5.4 pass V | Approved (owner, 28 Dec) | `app/select-business`, `features/identity/`, `app/layout.tsx` (wording) | Chrome with a temporary account and business, since deleted: a new user sees business creation, an invited member sees their business, creating one lands on `/desk`; phone width; lint, `tsc`, build, `identity.spec` FR-001 pass | Pass I |
| 5.4 pass I | Done | `app/select-business`, `app/page.tsx` | Signed out goes to sign-in; with no business, `/desk` and `/` go to business selection; opening an invited business lands on `/desk` and survives a reload; with a business chosen, the screen goes to `/desk`. Fixed: since 5.1, `/` showed the landing page to someone with no business | Next: 5.5 |
| 5.5 pass V | Approved (owner, 28 Dec) | `app/onboarding`, `features/brand/{brand-form,choice-field,wizard-extras}` | `brand.spec` and `references.spec` pass against the stub API (save and finish later, resume, required gaps, completion); 1440 and 390; lint, `tsc`, build. Role, team size and campaign goal are left out: the API cannot save them | Pass I |
| 5.5 pass I | Done | `app/onboarding`, `features/brand/actions.ts` | Against the stub API: signed out goes to sign-in; answers survive a reload; a stale edit is refused with a message; a role lowered to Viewer cannot save and cannot reopen the screen; a completed profile goes to `/brand`. Added the missing read-only billing message (not exercised) | Next: 6.1 |
| 6.1 pass V | Approved (owner, 28 Dec) | `app/(workspace)/layout`, `features/shell/`, `business-switcher`, `components/app/nav` | Prototype sidebar with real businesses, roles and credits. Stub API: switching, deep link after reload, settings link, sign out, read-only banner, phone menu. Full suite: 59 passed; `p2-journey` fixed (missed in 5.5) and rerun. Not run: FR-004, FR-005 and `status` "Connected" need the real API. 1440 and 390; lint, `tsc`, build | Pass I |
| 6.1 pass I | Done, except the real-API checks | `app/(workspace)/layout` | Stub API: every sidebar link and its current mark; Viewer sees no role controls or Create campaign; unreachable API shows "credits unavailable"; phone menu closes on Escape and on following a link. Fixed: Ctrl+B could hide the sidebar. FR-004, FR-005 and `status` not run: no `api/.env` in this checkout | Next: 6.2 |
| 6.2 pass V | Approved (owner, 28 Dec) | `app/(workspace)/desk`, `features/overview/` | New, set-up and empty states at 1440 and 390; Viewer sees no create links. Full suite against the stub API: 62 passed, 2 failed (need the real API), 4 behind them not run; `identity` keyboard and pending rerun and pass. Lint, `tsc`, build. Stat tiles, next-step card and stage board removed (not in the prototype); campaign table, team and access kept until 6.5 and 7.1 | Pass I |
| 6.2 pass I | Done | `app/(workspace)/desk` | Stub API: signed out goes to sign-in; Drafts view survives reload with the same hero; 9 page links resolve; API unreachable shows the retry panel. Fixed: a failed campaign list made the page look like a new business | Next: 6.3 |
| 6.3 pass V | Approved (owner, 28 Dec) | `app/(workspace)/brand`, `features/brand/` | Screenshots of the three tabs and phone; `brand`, `references` and `p2-journey` specs 12/12; stale save refused with the typed choice kept, reload shows the other save; Viewer cannot save; preview follows the form; lint, `tsc`, build. Snapshot panel replaced by the ad preview | Pass I |
| 6.3 pass I | Done | `app/(workspace)/brand` | Stub API: signed out goes to sign-in; unsaved edits survive tab switches; saved values and tab survive reload; a refused field opens its tab; a role removed mid-edit refuses the save and keeps typing; API unreachable shows the retry panel. No code change needed | Next: 6.4 |
| 5.1 change | Done (owner request, 28 Dec) | `app/page.tsx` | `/` shows the landing page to signed-in people too; `/sign-in` and `/sign-up` still send them to `/desk` | None |
| 6.4 pass V | Approved (owner, 28 Dec) | `app/(workspace)/organization`, `features/organization/business-profile.tsx` | Stub API: region and time zone survive reload; bad time zone and stale save refused with typing kept; Discard; rename of a test business and restore; switching business drops unsaved edits (fixed: they carried over); Viewer view only; unreachable API; 390 px without overflow; `occasions` spec 11/11; lint, `tsc`, build | Pass I |
| 6.4 pass I | Done | `features/organization/` | Stub API and the Clerk development instance: logo upload survives reload, a file that is not a picture is refused, removal; offline name save; role removed mid-edit; a Viewer of a second test business leaves it. Fixed: an offline change was reported as saved; **Leave business** used the Owner-only removal call, so it always failed | Next: 6.5 |
| 6.5 pass V | Approved (owner, 28 Dec) | `app/(workspace)/organization`, `features/organization/team-*` | Stub API, `team.spec` (11 tests): members and pending invitations listed, removed members and withdrawn invitations hidden, search and filters, invite, cancel, role change, removal, stale and last-Owner refusals, offline, Editor view only, old tab links, keyboard focus. Fixed: offline business creation reported no error; focus was lost after closing details. 1440 and 390 without overflow; lint, `tsc`, build. Full suite: 74 passed, 2 failed (need the real API), 4 behind them not run (`identity` keyboard and pending rerun and pass); after the last overview change the 42 affected tests pass. Team and access cards left the overview | Pass I |
| 6.5 pass I | Done | `features/organization/` | Read the API handlers: Owner only, inviting refused in read-only mode, removal allowed. Stub API, `team.spec` 15 tests: signed out goes to sign-in, unreachable API shows the retry panel, an unreadable list is reported and not shown as empty, a double click sends one invitation and the button shows Sending; `occasions` spec passes. Fixed: a success message stayed after switching business; losing the Owner role while inviting closed the form with no reason | Next: 7.1 |
| 7.1 pass V | Approved (owner, 28 Dec) | `app/(workspace)/campaigns`, `features/campaigns/campaign-list`, `desk` | The list moved from the overview to `/campaigns`: counts, resume card, library with search and status filter, details sheet. Stub API, `campaigns.spec` (9 tests): filtering, empty and no-match results, reload, resume, Viewer, more than 50 campaigns; new-campaign prefill stays covered by `p2-journey`. Fixed: typing inside a search scrambled it; details called a waiting plan "Draft". 1440, 900 and 390 without overflow; lint, `tsc`, build. Full suite: 82 passed, 2 failed (need the real API), 4 behind them (`identity` keyboard and pending rerun and pass) | Pass I |
| 7.1 pass I | Done | `features/campaigns/`, `app/(workspace)/campaigns` | Read the API handlers: every role may read; newest change first; 100 per page at most (the app asks for 50). Stub API, `campaigns.spec` 17 tests: signed out goes to sign-in, unreachable API and a failed list show the retry panel, loading states, reload, Viewer. Fixed: details appeared only after the whole list was read again; a failed read said "not found" or "No plan yet"; an unknown status in the address emptied the list; changes now refresh `/campaigns`. Lint, `tsc`, build. Full suite: 90 passed, 2 failed (need the real API), 4 behind them (`identity` keyboard and pending rerun and pass) | Next: 7.2 |
| 7.2 pass V | Approved (owner, 28 Dec) | `app/(workspace)/campaigns/new`, `features/campaigns/brief*`, `create-form` | One brief form with a live summary. Lifestyle checked: the API takes only On a model or Product only (D2), so Lifestyle is not offered. Saved fields and planning hints are separate sections. Stub API: `campaign-create.spec` 9 tests; `p2-journey` and `occasions` updated. 1440, 900 and 390 without overflow; lint, `tsc`, build. Fixed: a refusal showed above the screen while the buttons are below. Full suite: 89 passed, 3 failed (2 need the real API; `occasions` looked for the old wording and was corrected), 7 behind them not run. After the last edits `campaign-create`, `campaign-brief`, `occasions`, `p2-journey` and the `identity` keyboard and pending tests were rerun and pass; FR-004 and FR-005 still need the real API. A `campaign-brief` daily-budget test failed once (page on `/desk`) and passed in three later runs; cause not found | Pass I |
| 7.2 pass I | Done | `features/campaigns/`, `server/actions` | Read the API handlers: Owners and Editors only; a refusal is stored as its key's answer; a plan holds one credit. Stub API, `campaign-create.spec` 24 tests: signed out, unreachable API, loading, offline, role lost, no free slot, Back, business switch. Fixed: a repeat after a lost answer could go out as a new request; a brief typed for one business stayed after switching; offline showed no message; spaces passed as a name with a technical message; a past occasion left the field blank; unread occasions were hidden; a budget over the limit was sent. Lint, `tsc`, build. Full suite: 107 passed, 3 failed, 4 not run. Two failures need the real API. The third was the `campaigns.spec` signed-out test: Clerk's script on the open page restored the session after the cookies were cleared (checked; a visit without a session goes to sign-in). The test now leaves the page first and passed 4 of 4, as did the same test here. `identity` keyboard and pending rerun and pass; FR-004 and FR-005 still need the real API | Next: 7.3 |
| 7.3 pass V | Approved (owner, 28 Dec) | `app/(workspace)/campaigns/[id]`, `features/campaigns/brief-form`, `campaign-header` | The new campaign's sections and live summary, filled in from the campaign. Fields outside `editable_fields` are closed with the reason. Saving sends the loaded revision; a teammate's change is kept and can be loaded. Drafting saves changed details first and keeps its key after an unknown outcome, so a repeat asks for one plan; a failed draft is repeated on the same campaign with the same guidance. The old details and plan request forms are removed. The shared header now follows the prototype, so all campaign screens show it. Stub API: `campaign-brief.spec` 20 tests; `p2-journey` updated. 1440, 900 and 390 without overflow; lint, `tsc`, build. Full suite: 115 passed, 3 failed, 4 not run. Two failures need the real API; the third was a dropped connection to the stub in `campaign-create` and passed in 4 of 4 repeats. `identity` keyboard and pending rerun and pass; FR-004 and FR-005 still need the real API | Pass I |
| 7.3 pass I | Done | `features/campaigns/`, `campaigns/[id]/page.tsx`, `support/stub-p2` | Read the API handlers: only Owners and Editors save; the revision is checked first, so a repeat of the member's own lost save is refused as stale. Stub API, `campaign-brief.spec` 31 tests: signed out, unreachable API, loading, offline, role lost, business switch, Enter, spaces. Fixed: that refused repeat was shown as a teammate's change; a changed budget after a lost plan answer gave no clear reason; a field that closed while it was being typed in stayed open; an old failure was shown over a newer plan; a plan that could not be read vanished without a word. Lint, `tsc`, build. Full suite on the 7.3 pass V commit plus these fixes: 128 passed, 2 failed, 4 not run. Both failures need the real API; `identity` keyboard and pending rerun and pass; FR-004 and FR-005 still need the real API. The layout commit `43c3f13` landed meanwhile; on top of it `campaign-brief`, `p2-journey` and `plan-approval` pass, but the full suite has not been run | Next: 7.4 |
| 7.4 | Approved (owner, 28 Dec) | `app/live/events`, `features/shared/use-work`, `job-actions`, `features/planning/draft-progress` | Read the API's stream: events are numbered per business and replayed after the last ID; jobs report started, retrying and finished, no percentage. Added the live stream with checks at intervals as fallback (D53), and the prototype's drafting state on the brief and plan screens. Fixed: a plan opened without its link only offered **Reload**; the link of an older failed draft stopped following; checking ended after 90 seconds although recovery can take 6 minutes. Stub API with an event stream: `plan-progress.spec` 15 tests (instant result, second try, teammate, reconnect, repeated events, no stream, leaving, business switch, access lost, signed out, unreachable, long wait). 1440, 900 and 390 without overflow. Lint, `tsc`, build. Full suite on top of `f32d8fb`: 136 passed, 4 failed, 8 not run. Two failures need the real API (FR-003, system status; FR-004 and FR-005 behind them too; `identity` keyboard and pending rerun and pass). One was a real fault of this task, fixed: with several competitor websites the page waited 15 seconds between them. One was Clerk loading late in `team.spec`, which passes on rerun. After the fixes, on top of `02603ef`: `plan-progress`, `references`, `team`, `brand`, `campaign-brief`, `p2-journey` and `plan-approval`, 79 passed; the full suite has not been repeated there | Next: 7.5 |
| 7.5 pass V | Awaiting approval | `features/planning/` (`plan-view`, `phase-breakdown`, `plan-decision`, `decision-forms`, `proposal-form`, `plan-totals`, `split`), `campaigns/[id]/plan` | Compared `plan.html` (Strategic layout) with the screen at 1440, 900 and 390. Built on the layout of `43c3f13`: removed the second list of phases, lined up the rows, two-by-two figures and the prototype's order on phones, short date ranges, the decision card with its three actions, **Versions**. Added the edit dialog with live totals and **Fit phases** (D54), and the confirmation before approving. Fixed: a version edited on the real API would have said "drafted" (the API's word is `edited`, the stub said `edit`). Lint, `tsc`, build. `plan-approval` (11), `plan-split` (3), `campaign-brief`, `p2-journey` and `plan-progress` pass: 63 tests on the stub API; the full suite has not been run for this pass. Differences from the prototype: no location or language row (the plan has no such fields), brand profile version instead, the shared campaign header with the next action | Next: pass I after approval |

## Component list for design approval (4.3)

- **Reused as they were:** `ui/{breadcrumb,spinner,skeleton,progress-slide animation}`, `app/{skeletons,submit-button}`, Recharts.
- **Restyled to the prototype:** `ui/{button,input,textarea,select,input-group,label,checkbox,radio-group,switch,tabs,badge,avatar,dialog,dropdown-menu,sheet}`, `app/{form,page,surface,sunny}`, `ds/{card,stat,table}`, `campaign-header`, `creative-steps`, `job-watcher`.
- **Created:** `brand/{twin-a,twin-paths,twin-logo,twin-loader}`, `app/{inputs,confirm-dialog,layout,nav,stepper,data,chart-card,state-panel,offline-notice,task-progress}`.
- **Not yet used by any screen:** `twin-logo`, `layout`, `nav`, `data`, `chart-card`, `state-panel`, `offline-notice`. Phases 5–9 adopt them.
