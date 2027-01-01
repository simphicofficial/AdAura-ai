# AdAura design theme

AdAura is a campaign workspace for fashion businesses. The **current visual reference is [AdAura-Prototype-Reference/](AdAura-Prototype-Reference/)** (read-only), approved by the owner on 28 December 2026. It replaces the Agent OS theme (D50). The page is bright snow with white cards, onyx text and primary actions, rusty spice links, crimson carrot for selection and focus, and seashell selected surfaces. Headings may set one or two words in italic Instrument Serif.

**Migration status:** the shared tokens and fonts use the new theme (frontend tasks 1.1–1.4, [ADAURA-FRONTEND-TODOS.md](ADAURA-FRONTEND-TODOS.md), approved). The shared controls follow the prototype (tasks 2.1–2.5, approved); workspace layouts now follow the reference with a 220-262px desktop sidebar, a centered content area up to 1142px wide, light cards, onyx selected controls and rust italic heading accents. Screen verification continues in the progress tracker. Legacy descriptions remain for context and where a description below says violet, sun or pastel, the token of that name now holds the new colour. Behaviour and business rules still follow the server contracts and the [UI contract](docs/agent/UI-CONTRACT.md). The older `Adaura-Design-Prototype/` is historical.

The web client uses **[shadcn/ui](https://ui.shadcn.com)** (Radix primitives) on **Tailwind CSS v4** (D47). Icons are Lucide, as the prototype names them, plus the few the prototype draws itself.

In development, `http://localhost:3000/dev/components` shows the colour, type, radius and spacing samples. It answers 404 in a production build, and deleting `client/src/app/dev/` removes it with no other effect.

## Where the theme lives

| What | File |
| --- | --- |
| Color tokens, font names, radius, focus outline, Clerk overrides | [client/src/app/globals.css](client/src/app/globals.css) |
| shadcn components, customized in place | [client/src/components/ui/](client/src/components/ui) |
| Page header, status badge, decision panel, facts list, form message | [client/src/components/app/page.tsx](client/src/components/app/page.tsx) |
| AdAura elements: stage chip, icon tile, step thread, date tile, hanger illustration, stitch | [client/src/components/app/sunny.tsx](client/src/components/app/sunny.tsx) |
| Icon set: Lucide under AdAura's names, and the prototype's own settings, billing and state drawings (24 px grid, 1.75 stroke; 17 px and stroke 2 in buttons; filled 16% and stroke 2 for the open page in the sidebar) | [client/src/components/icons/index.tsx](client/src/components/icons/index.tsx) |
| Campaign header: path, title, stage chip, bar of the five campaign screens, next action with every guided step | [client/src/features/campaigns/campaign-header.tsx](client/src/features/campaigns/campaign-header.tsx) |
| Form field, field row, choice group (native radios as tiles) | [client/src/components/app/form.tsx](client/src/components/app/form.tsx) |
| Workspace shell: sidebar | [client/src/features/shell/](client/src/features/shell) |
| Clerk appearance | [client/src/app/layout.tsx](client/src/app/layout.tsx) and `features/identity/clerk-appearance.ts` |
| Design-system kit (D51): `DsCard`, `StatTile`, table title bar, toolbar, search, filter chip, row action | [client/src/components/ds/](client/src/components/ds) |

To add a component, run `pnpm dlx shadcn@latest add <name>` from `client/` and adjust the result in `components/ui/`. Use the app building blocks instead of one-off markup. A new shared icon goes in `components/icons/index.tsx`: use `named()` for a Lucide one, and `make()` only for a shape the prototype draws itself.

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

Radii: `rounded-xs` 6 px, `-sm` 9 (tabs), `-md` 11 (fields), `-lg` 12 (buttons), `-xl` 16, `-2xl` 22 (cards), `rounded-pill` 40. Elevation is `shadow-card`, `shadow-pop` or, on the campaign screens, `shadow-elevation` (`--elevation`, the prototype's soft card shadow). `--wash` (seashell to white) fills the panel that asks for a decision. `max-w-page` is 1180 px and `px-gutter` is `clamp(24px, 3vw, 44px)` (16 px on phones). Animations are off under `prefers-reduced-motion`.

## Shared controls (frontend Phase 2)

Use these instead of new markup. Measurements come from the prototype's `pages/design.css`.

| Control | Rule | File |
| --- | --- | --- |
| Logo | Two peaks (onyx and crimson) that morph into an all-onyx wordmark on hover or focus, instantly under reduced motion. A browser without CSS `d` shows the wordmark. 124 px wide, 136 px on the landing page, smaller below 1050, 600 and 370 px. `TwinLoader` draws the peaks once over a faint guide, then a light sweeps along them inside widening rings. The browser tab icon is the same two peaks on white | `components/brand/`, `src/app/icon.svg` |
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
| Content still loading | The shaped skeletons inside `LoadingRegion`. After 6 seconds `PageSkeleton` shows the loading `StatePanel` on a card above them (D79) | `components/app/skeletons.tsx` |
| Work that carries on after a click | `TaskProgress`: queued, running, slow, retrying, waiting, partial, completed, failed. A bar with a length only from real counts | `components/app/task-progress.tsx` |
| Connection lost | `OfflineNotice`, shown only while the browser is offline | `components/app/offline-notice.tsx` |

## Public landing page (task 5.1)

`/` follows the prototype's landing page. Its styles are in `client/src/features/landing/landing.css`, all scoped under `.landing`, and use the shared colour and font tokens. The workspace's heading colour and page tint are reset there.

## Account screens (task 5.2)

`AccountShell` (`client/src/features/identity/`) places the campaign showcase beside one Clerk form; its styles, including the Clerk control sizes, are in `account.css`. `/sign-in` and `/sign-up` use it. `/select-business` uses it with `BusinessShowcase` in place of the campaign slideshow. Clerk's word "organization" is replaced with "business" on that screen (`app/layout.tsx`).

## Components and interactions

- **Navigation.** The prototype's sidebar on a bright-snow ground beside the page in a white rounded card: wordmark, business switcher, one Workspace group (Notifications with its unread count, Campaigns, Performance, Calendar, Brand), then the credits card (opens Billing), Settings, Accounts & team, and the signed-in person with their role and account button (`features/shell/app-sidebar.tsx`, pieces in `components/app/nav.tsx`). The current page is seashell with an orange edge. The sidebar has the prototype's ground without a white overlay, and the business and person names are onyx. There is no top bar on desktop; below 768 px a slim bar holds the wordmark and a bordered rounded-square menu button that opens the sidebar as a sheet, and the page keeps its white rounded card.
- **Layout.** Page sections use `AutoGrid` (`components/app/surface.tsx`): `repeat(auto-fill | auto-fit, minmax(min(100%, X), 1fr))`, so columns and rows follow the screen width. Wide two-part areas (the desk table and its rail, performance charts) use container queries (`@container`, `@5xl:`) instead of viewport breakpoints.
- **Cards.** `SectionCard` is the one section frame: an `IconTile`, title, description, an optional action on the right, the body, and an optional muted footer for actions. `StatCard` is a figure with a label, an optional `DeltaPill` (green up, red down, with an arrow and the sign printed) and a hint. `MiniStat` is a small inline figure.
- **Tables.** New tables use the kit in `components/ds/table.tsx` (D51): `TableCard` with a `TableTitleBar` (title, count pill, saved-view `ViewTabs`), one `TableToolbar` row (`ToolbarSearch`, a dashed filter menu or an `ActiveFilter` chip with ×, "Clear all"), 11 px uppercase column labels between hairlines, fixed-layout 68 px rows where every cell stays on one line with an ellipsis, a violet-tint selected row with a 3 px violet edge, a quiet violet `RowAction` and a "More" menu that brightens on row hover, and a `TableFoot` count. Columns hide by the table's own width (container queries) rather than squeeze. Older screens still use the restyled shadcn `Table`. Tables scroll sideways inside their card below their minimum width.
- **Kit cards.** `DsCard` with `DsCardHead` (icon tile, one-line title, one-line subtitle, actions), `DsCardBody`, a `DsCardFoot`, `ListRow`, `KvRow` and `CountPill`. `StatTile` is the figure tile: icon and label, the value, a one-line foot and an optional action pinned to the bottom, so tiles in a row match in height.
- **Page headers.** A page opens with its title only: no eyebrow and no description line under it. Actions, status and the Preview pill sit on the right of the title row. Screens show, they do not explain: avoid helper paragraphs and card subtitles that repeat what the content already makes clear.
- **Overview (`/desk`).** A small orange kicker and "Welcome to *Business.*" with the role badge; the brand chip and **Create campaign** on the right. The setup strip shows only while the brand profile is incomplete. Then: a hero (white to seashell, a stock product photo labelled "Example") that starts the first campaign or resumes the waiting one; three shortcut cards (studio, next occasion, ad accounts); **Getting started** beside **Creative inspiration**; then an **All campaigns** link in the header leads to the list. Cards use 16 to 22 px corners and the card shadow. Pieces are in `features/overview/`.
- **Campaign screens, in general.** Their styles are the prototype's own rules under the same class names, in `client/src/app/(workspace)/campaigns/{list,brief,header,plan,studio,review,publish}.css`. Change a rule there, not with utilities on the element: these files win over Tailwind utilities. A refusal or a short confirmation is a toast (`components/app/toast.tsx`); a short question is an `AskDialog` (`components/app/ask-dialog.tsx`).
- **Campaign list (`/campaigns`).** "Your *campaigns.*" with **New campaign**, a white card of four counts that filter, the campaign to pick up beside **Up next**, then the **Campaign library**: search, status select and rows of picture, name, status, dates, budget and next step. **Manage** opens a dialog with what can be done with that campaign. Pieces are in `features/campaigns/`.
- **New campaign (`/campaigns/new`).** "← Campaigns", "New *campaign.*" and **Save draft** over a rule. Numbered white cards: details, objective, creative direction (picture cards) and audience and budget. A sticky **Live brief** card sits beside them. The footer says what comes next and holds **Save draft** and **Draft plan · 1 credit**. An existing campaign reuses the sections and summary (`features/campaigns/brief-*.tsx`).
- **Campaign brief (`/campaigns/{id}`).** The same sections and **Live brief** card, filled in, with **From your brand** folded under the last section. A failed draft and a withdrawn plan are messages above the sections. While a plan is drafted, the **Plan progress** panel stands there: the drawing mark, "Drafting your campaign *plan.*", one status line and three true steps. It never shows a percentage or invented steps, because the API reports none. The plan screen shows the same panel (`features/planning/draft-progress.tsx`).
- **Campaign header.** Each campaign screen opens with `CampaignHeader`: the path ("Campaigns / name"), the title, the save state and a round **More actions** button, then the step bar Brief, Plan, Photos & ads, Review and Publish. **See every step** under More actions explains the guided steps. On phones the step bar shows the open step in words.
- **Photos & ads (`/campaigns/{id}/products`).** Two tabs, Image and Content, beside a sticky preview that is drawn as the member chooses (`features/creative/{studio,studio-content,artboard}.tsx`). Model, fitting and the ads board sit in white cards with one panel for the main button (`step-rail.tsx`), beside the content from 961 px and below it on narrower screens.
- **Review (`/campaigns/{id}/review`).** Summary, Facebook preview, checks and the approval card in the prototype's columns (`review-ad.tsx`).
- **Publish (`/campaigns/{id}/publish`).** Numbered white cards for budget, schedule and accounts, the posting calendar, the score and a last approval (`features/publishing/`). Every text that could sound like real publishing says that the plan stays in this browser.
- **Plan (`/campaigns/{id}/plan`).** The prototype's Strategic layout. A white card holds the idea and four figures. Then the timeline (one tile per phase, the chosen one opens its details) beside the budget (a ring with one colour per phase and the list of amounts), and audience and placement beside the decision card and **Versions**. The decision card has **Approve plan**, **Edit plan** and **Ask for a new draft**, each opening a dialog. In the plan editor a seashell panel shows the planned spend and says in words what does not add up. Pieces are in `features/planning/`.
- **Approvals.** Each one (plan, content, publishing) is a card with the title, one plain sentence on what it does and does not do, and an onyx button. The plan and the posting plan ask again in a dialog; the ad asks for a tick first. Accepting a fitting works the same way.
- **Calendar (`/occasions`).** The design's parts and nothing under them: heading, one tool line, the grid beside the day's details, and "Suggested times" in the sample. Anything longer, such as a timing plan, opens in the calendar's dialog (D74).
- **Plan cards.** `PriceCard` draws the plans on the landing page and, smaller, in Billing. One card in the row is dark (onyx with a rusty glow): the recommended plan, or the business's own (D73).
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
- **Team management.** The Team tab of the settings screen, headed "Team *management.*" with **Invite member** on the right for an Owner. One card holds the title, a live count, search and role and status filters, then a row per person: initials on onyx (an envelope sign on seashell while invited), role badge, a dot and "Joined" or "Pending", a last-active indicator and a round chevron. Choosing a row opens one dialog with the role's permissions; changing a role, removing or cancelling are steps inside it, so a refusal shows where the person is looking.
- **Icons.** Section headers use `IconTile`: a 36 px rounded square tinted with a stage pastel and holding an AdAura icon. Icons are decorative (`aria-hidden`) and always sit beside a word.
- **Forms.** Dropdowns are the themed Radix `Select`: `NativeSelect` keeps the `<select>`-style API and posts through a hidden native select, and `SelectField` adds option descriptions and an "Other" choice that reveals a text input (used where the API stores free text: fashion category, brand voice). Inputs use the right type (`email`, `number`, `url`). The brand budget is a stepped slider with a typed amount and presets; the primary market is a combobox over a bundled list of places (no external service); the accent colour has a picker, a fashion palette and colours read from a logo in the browser. In tests use `choose()` from `tests/e2e/support/select.ts`, not `selectOption`. Errors sit under the field with `aria-describedby`. Form-level messages use `FormMessage`.
- **Focus and motion.** Every interactive element gets a 2 px crimson outline, with no halo. Inputs show a crimson border and a soft crimson ring. Animations are off under `prefers-reduced-motion`.

## Authentication and setup

Sign-in, sign-up and business setup use a split layout:

- **Left half:** the editorial photograph under a deep violet gradient (`bg-panel` behind it), the light wordmark, an extrabold headline and short points with sun checks. It is hidden below 1024 px, where the dark wordmark moves into the header.
- **Right half:** the heading and the Clerk form on the lilac page, in a 25 rem column. Clerk inputs and buttons are 44 px and `rounded-xl`, with a sun focus ring.

New accounts go straight to the setup (D75). It is a single column under a header with the wordmark, **Save and finish later**, "Step N of 3" and an orange progress line; short answer lists are chips (`ChoiceField`), visual treatments are cards, and Back and Continue stay on a bar at the bottom. See the [account shell](client/src/features/identity/account-shell.tsx).

## Reviewing the theme

`client/tests/visual/capture.mjs` signs in as the Playwright fixture owner and saves a full-page screenshot of every screen. Add `CAPTURE_MOBILE=1` for a 390 px viewport. It needs the stub API and a client pointed at it; see the [client README section](README.md#validate-the-scaffold).

## Maintaining the theme

When a shared visual decision changes, update this file in the same change: the token, its value, its purpose and a representative screen. The [UI contract](docs/agent/UI-CONTRACT.md) covers screen behavior and acceptance checks.
