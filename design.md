# AdAura design theme

AdAura is a campaign workspace for fashion businesses. The **current visual reference is [AdAura-Prototype-Reference/](AdAura-Prototype-Reference/)** (read-only), approved by the owner on 28 December 2026. It replaces the Agent OS theme (D50). The page is bright snow with white cards, onyx text and primary actions, rusty spice links, crimson carrot for selection and focus, and seashell selected surfaces. Headings may set one or two words in italic Instrument Serif.

**Migration status:** the shared tokens and fonts use the new theme (frontend tasks 1.1–1.4, [ADAURA-FRONTEND-TODOS.md](ADAURA-FRONTEND-TODOS.md), approved). The shared controls follow the prototype (tasks 2.1–2.5, approved); workspace layouts now follow the reference with a 220-262px desktop sidebar, a centered content area up to 1142px wide, light cards, onyx selected controls and rust italic heading accents. Screen verification continues in the progress tracker. Legacy descriptions remain for context and where a description below says violet, sun or pastel, the token of that name now holds the new colour. Behaviour and business rules still follow the server contracts and the [UI contract](docs/agent/UI-CONTRACT.md). The older `Adaura-Design-Prototype/` is historical.

The web client uses **[shadcn/ui](https://ui.shadcn.com)** (Radix primitives) on **Tailwind CSS v4** (D47). AdAura has its own icon set; the shadcn primitives still use Lucide inside.

In development, `http://localhost:3000/dev/components` shows the colour, type, radius and spacing samples. It answers 404 in a production build, and deleting `client/src/app/dev/` removes it with no other effect.

## Where the theme lives

| What | File |
| --- | --- |
| Color tokens, font names, radius, focus outline, Clerk overrides | [client/src/app/globals.css](client/src/app/globals.css) |
| shadcn components, customized in place | [client/src/components/ui/](client/src/components/ui) |
| Page header, status badge, decision panel, facts list, form message | [client/src/components/app/page.tsx](client/src/components/app/page.tsx) |
| AdAura elements: stage chip, icon tile, step thread, date tile, hanger illustration, stitch | [client/src/components/app/sunny.tsx](client/src/components/app/sunny.tsx) |
| AdAura icon set (37 line icons, 24 px grid, 1.75 stroke) | [client/src/components/icons/index.tsx](client/src/components/icons/index.tsx) |
| Campaign header: path, title, stage chip, bar of the five campaign screens, next action with every guided step | [client/src/features/campaigns/campaign-header.tsx](client/src/features/campaigns/campaign-header.tsx) |
| Form field, field row, choice group (native radios as tiles) | [client/src/components/app/form.tsx](client/src/components/app/form.tsx) |
| Workspace shell: sidebar | [client/src/features/shell/](client/src/features/shell) |
| Clerk appearance | [client/src/app/layout.tsx](client/src/app/layout.tsx) and `features/identity/clerk-appearance.ts` |
| Design-system kit (D51): `DsCard`, `StatTile`, table title bar, toolbar, search, filter chip, row action | [client/src/components/ds/](client/src/components/ds) |

To add a component, run `pnpm dlx shadcn@latest add <name>` from `client/` and adjust the result in `components/ui/`. Use the app building blocks instead of one-off markup. A new icon goes in `components/icons/index.tsx` as one path on the same grid.

## Color palette

The tokens are CSS variables. Tailwind exposes them as `bg-<name>`, `text-<name>` and so on.

| Colour | Token | Value | Where to use it |
| --- | --- | --- | --- |
| Onyx | `--onyx` (`--foreground`, `--primary`, `--panel`) | `#16161A` | Text, primary buttons, decision panels |
| Rusty spice | `--rusty-spice` (`--destructive`, `--accent-foreground`) | `#B83D12` | Links, alerts, selected text, primary button hover |
| Crimson carrot | `--crimson-carrot` (`--ring`, `--sun`, `--chart-1`) | `#F2500F` | Selection, focus outline, current step, charts. Not for small text |
| Seashell | `--seashell` (`--accent`, `--secondary`) | `#FFF2EB` | Selected surfaces |
| Bright snow | `--bright-snow` (`--background`) | `#F6F6F7` | Page background |
| White | `--white` (`--card`) | `#FFFFFF` | Cards and fields |

`--muted-foreground` (onyx 70%), `--border` (12%) and `--input` (26%) are mixes with white, as in the prototype's `pages/palette.css`. Two values are deliberately stronger than the prototype: `--control-border` (52%, so a field edge reaches 3:1) and `--subtle` (63%, so small grey text reaches 4.5:1). Success and warning stay green and amber and always carry a label. Measured contrast: onyx on the page 16.7:1, muted text 6.2:1, rusty spice on seashell 5.2:1, onyx on crimson 5.1:1, focus outline 3.3:1 on the page.

The old names (`--violet*`, `--sun*`, `--stage-*`) are aliases for unmigrated screens; remove each when nothing uses it. `stageFamily(stage)` in `sunny.tsx` maps campaign stages to four families, which now share warm and neutral colours, so the stage label is what tells them apart. There is no dark mode yet.

## Typography and spacing

**Geist** for text and controls, **Instrument Serif** italic for heading accents (`<em className="display-accent">`), **Noto Nastaliq Urdu** for Urdu (mark it `lang="ur"`), all through `next/font`. Sizes from the prototype: page title 40/46 (30–33 on smaller screens), figures 28/32, section title 19/26, body 14/21, labels never below 12. Headings track −0.02 em (−0.035 em for `h1`).

Radii: `rounded-xs` 6 px, `-sm` 9 (tabs), `-md` 11 (fields), `-lg` 12 (buttons), `-xl` 16, `-2xl` 22 (cards), `rounded-pill` 40. Elevation is `shadow-card` or `shadow-pop`. `max-w-page` is 1180 px and `px-gutter` is `clamp(24px, 3vw, 44px)` (16 px on phones). Animations are off under `prefers-reduced-motion`.

## Shared controls (frontend Phase 2)

Use these instead of new markup. Measurements come from the prototype's `pages/design.css`.

| Control | Rule | File |
| --- | --- | --- |
| Logo | Two peaks (onyx and crimson) that morph into an all-onyx wordmark on hover or focus, instantly under reduced motion. A browser without CSS `d` shows the wordmark. `TwinLoader` draws the peaks inside widening rings | `components/brand/` |
| Buttons | 40 px (32 small, 46 large), 550 weight, slight press. `default` onyx (rusty on hover), `outline`/`secondary` white with a hairline, `ghost`, `destructive` white with rusty text, `soft` seashell, `link`. Icon-only buttons need an `aria-label` | `components/ui/button.tsx` |
| Fields | 42 px, 11 px radius, one `field-control` utility for inputs, textareas, selects and input groups. Errors are rusty text with an icon | `globals.css`, `components/app/form.tsx`, `components/app/inputs.tsx` (password, search, prefix) |
| Choices | Cards turn seashell with a crimson ring and tick. Checkbox, radio and switch fill crimson | `ChoiceGroup`, `components/ui/` |
| Tabs | Segmented (raised white chip) or `variant="line"` (rusty text, crimson underline) | `components/ui/tabs.tsx` |
| Badges | Pill with an optional status `dot`; the words always state the status | `components/ui/badge.tsx` |
| Overlays | 22 px dialog over a blurred onyx veil. Ask before a consequential action with `ConfirmDialog` | `components/ui/dialog.tsx`, `components/app/confirm-dialog.tsx` |

## Layout and data parts (frontend Phase 3)

| Part | Rule | File |
| --- | --- | --- |
| Page structure | `PageContainer` (1180 px, 32 px gaps), `Crumbs`, `SectionHeading`, `Columns` (2:1, 1:1, 1:1:1, by container width) and `StickyPanel` | `components/app/layout.tsx` |
| Title block | `PageHeader`: rusty uppercase kicker, large title at 550 weight, `<em>` in the italic accent, actions aligned to the bottom | `components/app/page.tsx` |
| Sidebar pieces | `NavLink`, `SwitcherButton`, `CreditsCard` (says when the balance is unavailable), `UserRow`. Not yet in the live shell (task 6.1) | `components/app/nav.tsx` |
| Step bar | Done steps tick, current step onyx, later steps quiet. Narrow bars show only the current label. Used by the campaign steps and the Photos & ads steps | `components/app/stepper.tsx` |
| Figures | `MetricStrip`. Zero prints as 0, a missing value says so, an estimate is labelled | `components/app/data.tsx` |
| Lists and charts | `Pagination` (plain links) and `ChartCard` (says when there is no data) | `components/app/data.tsx`, `chart-card.tsx` |

Buttons on workspace pages are pills, as in the prototype; dialogs and account forms keep the 12 px radius.

## Feedback states (frontend Phase 4)

| Need | Use | File |
| --- | --- | --- |
| Nothing else to show: loading, success, empty, warning, error, offline, permission, session, read-only, credits | `StatePanel` (`kind`, a title with `<em>` accent, one sentence, actions). Pass `live` when it replaces content after load | `components/app/state-panel.tsx` |
| A small outcome beside a form | `FormMessage` (`success`, `info`, `warning`, `error`) | `components/app/page.tsx` |
| Content still loading | The shaped skeletons inside `LoadingRegion` | `components/app/skeletons.tsx` |
| Work that carries on after a click | `TaskProgress`: queued, running, slow, retrying, waiting, partial, completed, failed. A bar with a length only from real counts | `components/app/task-progress.tsx` |
| Connection lost | `OfflineNotice`, shown only while the browser is offline | `components/app/offline-notice.tsx` |

## Public landing page (task 5.1)

`/` follows the prototype's landing page. Its styles are in `client/src/features/landing/landing.css`, all scoped under `.landing`, and use the shared colour and font tokens. The workspace's heading colour and page tint are reset there.

## Account screens (task 5.2)

`AccountShell` (`client/src/features/identity/`) places the campaign showcase beside one Clerk form; its styles, including the Clerk control sizes, are in `account.css`. `/sign-in` and `/sign-up` use it (sign-up adds the setup tracker). `/select-business` uses it with `BusinessShowcase` in place of the campaign slideshow. Clerk's word "organization" is replaced with "business" on that screen (`app/layout.tsx`).

## Components and interactions

- **Navigation.** The prototype's sidebar on a bright-snow ground beside the page in a white rounded card: wordmark, business switcher, one Workspace group (Notifications with its unread count, Campaigns, Performance, Calendar, Brand), then the credits card (opens Billing), Settings, Accounts & team, and the signed-in person with their role and account button (`features/shell/app-sidebar.tsx`, pieces in `components/app/nav.tsx`). The current page is seashell with an orange edge. There is no top bar on desktop; below 768 px a slim bar holds the wordmark and a menu button that opens the sidebar as a sheet.
- **Layout.** Page sections use `AutoGrid` (`components/app/surface.tsx`): `repeat(auto-fill | auto-fit, minmax(min(100%, X), 1fr))`, so columns and rows follow the screen width. Wide two-part areas (the desk table and its rail, performance charts) use container queries (`@container`, `@5xl:`) instead of viewport breakpoints.
- **Cards.** `SectionCard` is the one section frame: an `IconTile`, title, description, an optional action on the right, the body, and an optional muted footer for actions. `StatCard` is a figure with a label, an optional `DeltaPill` (green up, red down, with an arrow and the sign printed) and a hint. `MiniStat` is a small inline figure.
- **Tables.** New tables use the kit in `components/ds/table.tsx` (D51): `TableCard` with a `TableTitleBar` (title, count pill, saved-view `ViewTabs`), one `TableToolbar` row (`ToolbarSearch`, a dashed filter menu or an `ActiveFilter` chip with ×, "Clear all"), 11 px uppercase column labels between hairlines, fixed-layout 68 px rows where every cell stays on one line with an ellipsis, a violet-tint selected row with a 3 px violet edge, a quiet violet `RowAction` and a "More" menu that brightens on row hover, and a `TableFoot` count. Columns hide by the table's own width (container queries) rather than squeeze. Older screens still use the restyled shadcn `Table`. Tables scroll sideways inside their card below their minimum width.
- **Kit cards.** `DsCard` with `DsCardHead` (icon tile, one-line title, one-line subtitle, actions), `DsCardBody`, a `DsCardFoot`, `ListRow`, `KvRow` and `CountPill`. `StatTile` is the figure tile: icon and label, the value, a one-line foot and an optional action pinned to the bottom, so tiles in a row match in height.
- **Page headers.** A page opens with its title only: no eyebrow and no description line under it. Actions, status and the Preview pill sit on the right of the title row. Screens show, they do not explain: avoid helper paragraphs and card subtitles that repeat what the content already makes clear.
- **Overview (`/desk`).** A small orange kicker and "Welcome to *Business.*" with the role badge; the brand chip and **Create campaign** on the right. The setup strip shows only while the brand profile is incomplete. Then: a hero (white to seashell, a stock product photo labelled "Example") that starts the first campaign or resumes the waiting one; three shortcut cards (studio, next occasion, ad accounts); **Getting started** beside **Creative inspiration**; then an **All campaigns** link in the header leads to the list. Cards use 16 to 22 px corners and the card shadow. Pieces are in `features/overview/`.
- **Campaign list (`/campaigns`).** An orange kicker and "Your *campaigns.*" with **New campaign**. A white card of four counts, each a filter (the chosen one is seashell). Then the campaign to pick up (white to seashell, an example photo, its next step) beside **Up next**, and the **Campaign library** card: live count, search, status select and rows of thumbnail tile, name, status badge (onyx with an orange dot when live), objective, date, next step and a round menu button. Details open in a right-hand sheet. Columns collapse by container width. Pieces are in `features/campaigns/`.
- **New campaign (`/campaigns/new`).** "← Campaigns", "New *campaign.*" and **Save draft** over a rule. Numbered white cards: details, objective (icon tile beside its name and one plain reason), creative direction (picture cards with the check mark on the picture, side by side; a small picture beside the text on phones), then dates and budget. A sticky **Live brief** card (seashell to white, an example photo, the chosen values, the budget large in rust) sits beside them from a 56rem content width and below them otherwise. The footer says what comes next and holds **Save draft** and **Draft plan · 1 credit**. Sections and summary are in `features/campaigns/brief-*.tsx`, and an existing campaign reuses them.
- **Campaign brief (`/campaigns/{id}`).** The same sections and **Live brief** card, filled in; with a plan, the card adds the duration and the total budget. Section 4 is dates and budget until there is a plan, then **Your proposed campaign**. A failed draft and a withdrawn plan are messages above the sections. While a plan is drafted, the **Plan progress** panel stands there: the drawing mark, "Drafting your campaign *plan.*", one status line and three true steps (brief saved, AdAura plans, you approve). It never shows a percentage or invented steps, because the API reports none. The plan screen shows the same panel (`features/planning/draft-progress.tsx`). The footer shows "All changes saved" or "Unsaved changes", then **Save draft** and **Draft plan · 1 credit**, or **Save changes** and **View current plan**. It is in `features/campaigns/brief-form.tsx`.
- **Campaign screens.** Each one opens with `CampaignHeader`: the path ("‹ Campaigns / name"), the title and stage chip over a rule, then one pill bar for Brief, Plan, Photos, Ads, Review and Publish (the open screen is onyx with an orange icon, a done one has a rust tick, and it wraps to two rows on narrow screens). A seashell row gives the next action; **See every step** opens the six guided steps. The Photos step of an on-model campaign adds underlined tabs (Product, Model, Fitting). Photo and ad steps keep their one main button in a seashell panel on the right (`features/creative/step-rail.tsx`), with smaller white cards under it; on narrow screens the panel follows the content. Review sets the Facebook Feed preview, the checks and the approval panel in three columns from 1171px. In the step thread, done beads are violet with a tick on a violet line, the current bead is sun with a halo, and upcoming beads are dashed. Each bead has screen-reader text for its state.
- **Plan (`/campaigns/{id}/plan`).** The prototype's Strategic layout. A white card holds the idea and four figures (objective in rust, duration, planned spend, daily average; two by two below 48rem of content width). Then two columns whose rows line up: the timeline (one tile per phase, the chosen one onyx, its details on accent tint) beside the budget (a ring with one colour per phase and the list of amounts), and audience and placement beside the decision card and **Versions**. The decision card has **Approve plan** (onyx), **Edit plan** (outline) and **Ask for a new draft** (plain), each opening a dialog. In the plan editor a seashell panel shows the planned spend and says in words what does not add up. Pieces are in `features/planning/`.
- **Approval bars.** Every approval (G1 plan, G2 content, G3 publishing) ends on a deep violet bar: a sun icon tile, the title in panel ink, a checkbox for what the member confirms, and the `inverse` button. Large pictures and the text editor sit in charcoal `DecisionPanel`s beside white cards.
- **Prices and scores.** A billable button has a sun-soft `CostTag` beside it ("4 credits", "Free"). Review scores use `ScoreChip` ("8 / 10"): mint from 8, butter from 6, blush below; the number is always printed.
- **Charts.** shadcn `chart` (Recharts 3). One global filter bar (date presets, a calendar range, compare-with-previous, campaign) drives every chart on the screen. The current period is a violet area, the previous period an amber dashed line, with a legend, a crosshair tooltip, a table view and a CSV download. Sparklines sit in KPI cards and table rows. Status colours are not reused for series. The filter bar holds only controls and stays on one line on laptop widths; the data freshness ("Updated today, 13:45", or "Last retrieved…" in red when stale) sits on the title row beside the Preview pill.
- **Preview screens.** A screen not yet connected to its API shows a small dashed **Preview · sample data** pill on its title row (`PreviewNotice`, labelled "Design preview"). Where the screen has designed states, the pill opens a menu of them (`?state=`). Remove the pill when the screen is wired.
- **Actions.** Each area has one filled violet button with a specific label ("Approve plan", "Open the plan"). Secondary actions use outline buttons, and tertiary actions use secondary or ghost. On deep violet panels, use the `inverse` (sun) or `panel-outline` variant. Buttons lead with a Lucide or AdAura icon. `Button loading` (or `loadingText`) swaps the icon for a spinner, disables the button and sets `aria-busy`; in server-action forms `SubmitButton` does this from `useFormStatus`, spinning only the button that was pressed.
- **Grids without gaps.** Cards in one row stretch to the same height (no `items-start`); `SectionCard` content grows to fill, actions sit at the bottom (`mt-auto`), and lists fill with `auto-rows-fr`. Use fixed column counts that divide the cards evenly (for example 2 then 3 columns, with the odd card spanning) and share one column template between stacked rows, so no card is left alone beside empty space.
- **Loading.** Every route has a `loading.tsx` with `PageSkeleton` (`components/app/skeletons.tsx`: header, stat, card, table and chart skeletons with a shimmer). Data that loads separately inside a page (desk overview, inspector and team; brand references) sits in its own `<Suspense>` boundary with a matching skeleton, so the rest of the page is usable first. Shimmer stops under reduced motion. Navigation never shows a spinner on the link: a route change moves at once to that route's skeleton. A page starts all its independent API reads together (React `cache()` loaders such as `getMe`, started before the first `await`). Visited pages are not kept in the browser: a plan or approval must always show the latest version, so every visit reads fresh data behind its skeleton. Client tabs (Brand profile, Performance measures) switch instantly with no request.
- **Shared tabs.** `components/ui/tabs.tsx` scrolls sideways on narrow screens. Keep every tab decoration inside the list's 4 px padding: anything past it adds a vertical scrollbar.
- **Brand profile.** Heading "Brand *profile.*" with the setup state, saved version and **Save changes** on the right. A pill tab bar (Brand details, Ad style, Planning; the open tab is onyx) over 20 px cards with a seashell icon tile. Language and voice are radio cards; visual treatment is three photo cards. A sticky **Ad preview** (seashell gradient, "Sample" badge) sits beside the form and follows it; below 896 px of page width it moves underneath. A dot marks a tab with a missing required field. All profile fields stay mounted, so one save posts every tab; a failed save opens the first tab with an error. Competitor references stream into Planning with their own save.
- **Business switcher and settings.** AdAura draws its own switcher menu and Business settings page (`features/organization/`) over Clerk's organization hooks (`useOrganization`, `useOrganizationList`, `setActive`); Clerk's prebuilt organization widgets are not used in the workspace.
- **Business settings.** Use the workspace heading, right-aligned save state and shared underline navigation. The warm profile banner sits above Contact details and Regional preferences. Stack the cards below 1060 px, then stack the fields at 740 px. Follow with Email notifications, Workspace access and the save footer.
- **Ad accounts.** The settings header shows slot usage and the primary connection action. Place the expired-access warning above the account groups. Each group has one management action and paired Facebook Page and Instagram profile cards. Stack cards at 740 px and below. Demo controls belong inside Manage account.
- **Billing and plans.** Use the same heading and navigation with one expandable menu for Subscription, Credits, Payments and Compare plans. Subscription opens onto the tinted plan and workspace limits cards. The plan comparison uses the landing page thread motif and onyx for the current subscription.
- **Team management.** The Team tab of the settings screen, headed "Team *management.*" with **Invite member** on the right for an Owner. One card holds the title, a live count, search and role and status filters, then a row per person: initials on onyx (a mail icon on seashell while invited), role badge, a dot and "Joined" or "Pending", a last-active indicator and a round chevron. Choosing a row opens one dialog with the role's permissions; changing a role, removing or cancelling are steps inside it, so a refusal shows where the person is looking.
- **Icons.** Section headers use `IconTile`: a 36 px rounded square tinted with a stage pastel and holding an AdAura icon. Icons are decorative (`aria-hidden`) and always sit beside a word.
- **Forms.** Dropdowns are the themed Radix `Select`: `NativeSelect` keeps the `<select>`-style API and posts through a hidden native select, and `SelectField` adds option descriptions and an "Other" choice that reveals a text input (used where the API stores free text: fashion category, brand voice). Inputs use the right type (`email`, `number`, `url`). The brand budget is a stepped slider with a typed amount and presets; the primary market is a combobox over a bundled list of places (no external service); the accent colour has a picker, a fashion palette and colours read from a logo in the browser. In tests use `choose()` from `tests/e2e/support/select.ts`, not `selectOption`. Errors sit under the field with `aria-describedby`. Form-level messages use `FormMessage`.
- **Focus and motion.** Every interactive element gets a 2 px crimson outline, with no halo. Inputs show a crimson border and a soft crimson ring. Animations are off under `prefers-reduced-motion`.

## Authentication and setup

Sign-in, sign-up and business setup use a split layout:

- **Left half:** the editorial photograph under a deep violet gradient (`bg-panel` behind it), the light wordmark, an extrabold headline and short points with sun checks. It is hidden below 1024 px, where the dark wordmark moves into the header.
- **Right half:** the heading and the Clerk form on the lilac page, in a 25 rem column. Clerk inputs and buttons are 44 px and `rounded-xl`, with a sun focus ring.

New accounts see a three-step tracker: violet beads for done steps and a sun bead for the current one. Brand onboarding is a single column under a header with the wordmark, **Save and finish later**, "Step N of 4" and an orange progress line; short answer lists are chips (`ChoiceField`), visual treatments are cards, and Back and Continue stay on a bar at the bottom. See the [account shell](client/src/features/identity/account-shell.tsx).

## Reviewing the theme

`client/tests/visual/capture.mjs` signs in as the Playwright fixture owner and saves a full-page screenshot of every screen. Add `CAPTURE_MOBILE=1` for a 390 px viewport. It needs the stub API and a client pointed at it; see the [client README section](README.md#validate-the-scaffold).

## Maintaining the theme

When a shared visual decision changes, update this file in the same change: the token, its value, its purpose and a representative screen. The [UI contract](docs/agent/UI-CONTRACT.md) covers screen behavior and acceptance checks.
