# AdAura design theme: Agent OS

AdAura is a campaign workspace for fashion businesses. Its theme is **Agent OS**, chosen by the owner on 13 December 2026 (D50 in the [alignment register](docs/agent/ALIGNMENT.md)); it replaces Sunny studio (D48) and keeps every screen's structure. The page is pale lilac with soft violet and sun glows behind white cards. A frosted white sidebar frames it. Violet marks actions and selection, deep violet panels hold the thing being decided, and a bright violet hero card shows the next step. Four soft pastels still show which step each campaign is at, and sun yellow still marks the one thing to do next. The concept boards are on the design canvas page "AdAura · our screens in the Agent OS theme".

The web client uses **[shadcn/ui](https://ui.shadcn.com)** (Radix primitives) on **Tailwind CSS v4** (D47). AdAura has its own icon set; the shadcn primitives still use Lucide inside. The [prototype](Adaura-Design-Prototype/index.html) is historical reference only. The shipped look follows this file.

## Where the theme lives

| What | File |
| --- | --- |
| Color tokens, font, radius, focus halo, Clerk overrides | [client/src/app/globals.css](client/src/app/globals.css) |
| shadcn components, customized in place | [client/src/components/ui/](client/src/components/ui) |
| Page header, status badge, decision panel, facts list, form message | [client/src/components/app/page.tsx](client/src/components/app/page.tsx) |
| AdAura elements: stage chip, icon tile, step thread, date tile, hanger illustration, stitch | [client/src/components/app/sunny.tsx](client/src/components/app/sunny.tsx) |
| AdAura icon set (37 line icons, 24 px grid, 1.75 stroke) | [client/src/components/icons/index.tsx](client/src/components/icons/index.tsx) |
| Campaign header: stage tile, title, step thread, Brief / Plan / Photos & ads tabs | [client/src/features/campaigns/campaign-header.tsx](client/src/features/campaigns/campaign-header.tsx) |
| Form field, field row, choice group (native radios as tiles) | [client/src/components/app/form.tsx](client/src/components/app/form.tsx) |
| Workspace shell: collapsible sidebar and top bar | [client/src/features/shell/](client/src/features/shell) |
| Clerk appearance | [client/src/app/layout.tsx](client/src/app/layout.tsx) and `features/identity/clerk-appearance.ts` |
| Design-system kit (D51, D52): `DsCard`, `StatTile`, table title bar, toolbar, search, filter chip, row action; chart pieces (`Segmented`, `Legend`, `ChartTip`, `Sparkline`, `RankedBars`, `Meter`) | [client/src/components/ds/](client/src/components/ds) |

To add a component, run `pnpm dlx shadcn@latest add <name>` from `client/` and adjust the result in `components/ui/`. Use the app building blocks instead of one-off markup. A new icon goes in `components/icons/index.tsx` as one path on the same grid.

## Color palette

The tokens are CSS variables. Tailwind exposes them as `bg-<name>`, `text-<name>` and so on.

| Role | Token | Value | Where to use it |
| --- | --- | --- | --- |
| Page | `--background` | `#F7F6FB` lilac, with violet and sun radial glows on `body` | Page background |
| Surface | `--card` | white | Cards, inputs, tables, popovers |
| Text | `--foreground` / `--muted-foreground` | `#1B1830` ink / `#5F5A75` slate | Headings and values / labels and helper text |
| Lines | `--border` / `--input` | `#E6E3F0` / `#D3CEE4` | Card and table borders / control borders. Every card has a visible border. |
| Elevation | `--shadow-card` / `--shadow-pop` | two soft ink shadows | Cards (`shadow-card`) / menus, dialogs, the featured plan (`shadow-pop`) |
| Primary | `--primary`, `--violet` / `--violet-soft` / `--violet-2` | `#6D4AFF` / `#F1EDFF` / `#9B7BFF` | The one filled action per area (a violet gradient), done step beads, the selected row's leading edge, the active sidebar item (`violet-soft`) |
| Sun | `--sun` / `--sun-soft` / `--sun-deep` | `#FFD76A` / `#FFF6DA` / `#B07D00` | The current step, the next-action row, the button on violet panels (`inverse` or `sun` variants). A flat fill only: never a glow, halo, shadow, ring or border (D51) |
| Kit surfaces | `--surface-sunken` / `--surface-hover` / `--line-soft` / `--violet-tint` / `--violet-ink` | `#FAF9FD` / `#FAF8FF` / `#EFEDF5` / `#F4F0FF` / `#5A35F0` | Table header bands and card footers / row hover / dividers inside cards / selected row / quiet row actions and links |
| Stage: brief and plan | `--stage-brief` / `-ink` | `#EFEAFF` / `#4B2FD1` lilac | Campaigns being briefed or planned; also the info tone |
| Stage: approval | `--stage-approval` / `-ink` | `#FFF3CC` / `#6E4C00` butter | Waiting for an Owner or Editor to approve; also the warning tone |
| Stage: photos and ads | `--stage-creative` / `-ink` | `#FFE9F0` / `#9C2B4D` rose | Creative inputs and content |
| Stage: live | `--stage-live` / `-ink` | `#E2F5EE` / `#14664F` mint | Publishing and running ads; also the success tone |
| Destructive | `--destructive` | `#B4233F` | Delete and remove actions |
| Decision panel | `--panel*`, `.bg-panel` | deep violet `#1F1745` with a radial glow (`--panel-gradient`) | Campaign inspector, the plan idea, budget, timing plan, the decision bars |
| Hero | `.bg-aura`, `.aura-glow` | bright violet radial gradient (`--aura-gradient`) with a sun glow in the corner | The desk's next-step card; one per screen at most |
| Sidebar | `--sidebar*` | frosted white (72% white, blurred) | Navigation; the active item is a violet-tinted pill |
| Charts | `--chart-1` … `--chart-5` | `#6D4AFF` violet, `#E0A800` amber, `#0E8FBF` blue, `#D04A68` rose, `#7A5C00` deep amber; gridlines `--chart-grid` `#EFEDF5`; sequential ramp `--chart-seq-1` … `-5` (`#F1EDFF` to `#5A35F0`) | Series in fixed order (validated with the dataviz palette check: colour-blind separation passes; amber is below 3:1 on white, so series always have a legend, labels or a table view) |

`stageFamily(stage)` in `sunny.tsx` maps every campaign stage to one of the four families. Always pair a stage color with its label (`StageChip`). Color never carries meaning by itself. There is no dark mode yet.

## Typography and spacing

**Manrope** (loaded with `next/font`) is the only font. The type scale follows the design system (D51): page titles 30/36 px extrabold with −0.03 em tracking (26 px on phones), the hero 28/34 px, figures 28/32 px, section titles 19/26 px, card titles 16/22 px, body and labels 13.5–14 px, supporting text 12–12.5 px, uppercase labels 11 px with 0.06–0.07 em tracking, badges 11.5 px. Eyebrows are 14 px semibold in sentence case. Use `tabular-nums` for amounts and counts.

Radii come from the design system (D51): `rounded-xs` 6 px, `-sm` 8, `-md` 10, `-lg` 12, `-xl` 16, `-2xl` 20, and full for pills. Cards, panels and the hero are 20 px with `shadow-card` (a hairline ring plus a soft lift, no border); wells, menus, choices and callouts 16 px; buttons, inputs and selects 12 px; small buttons, search and segmented items 10 px; row actions and menu items 8 px; checkboxes 6 px. Controls are 40 px (32 px small, 46 px large); inputs have a 1 px `--control-border` inset ring that turns into a 1.5 px violet ring with a soft violet halo on focus. Table rows are 56 px. The top bar is 64 px and the sidebar 256 px. Main content has 28 px side padding on desktop and 16 px on mobile.

## Components and interactions

- **Navigation.** The shadcn `Sidebar` with `collapsible="icon"`, styled as the design system's AppShell: frosted white (72%, 12 px blur) with 18/14 px padding, a 32 px conic violet-to-sun mark beside the word AdAura, 11 px uppercase group labels, 40 px items with 12 px radius, and a violet-soft active item in violet ink. Notifications carries a rose unread count. Three groups: Workspace (desk, occasions, brand), Results (Performance, Notifications) and Settings (Accounts & team, Billing). A lilac-to-sun card in the footer links to the ad accounts. The top bar is 64 px, white at 60% with a blur; the bell is a 38 px icon button with a rose dot, and the business switcher is a 38 px pill with an ink mark carrying sun initials and the business name on one line; below 640 px it drops the breadcrumb so the bell and business switcher fit. Below 768 px the sidebar opens as a sheet.
- **Layout.** Page sections use `AutoGrid` (`components/app/surface.tsx`): `repeat(auto-fill | auto-fit, minmax(min(100%, X), 1fr))`, so columns and rows follow the screen width. Wide two-part areas (the desk table and its rail, performance charts) use container queries (`@container`, `@5xl:`) instead of viewport breakpoints.
- **Cards.** `SectionCard` is the one section frame: an `IconTile`, title, description, an optional action on the right, the body, and an optional muted footer for actions. `StatCard` is a figure with a label, an optional `DeltaPill` (green up, red down, with an arrow and the sign printed) and a hint. `MiniStat` is a small inline figure.
- **Tables.** New tables use the kit in `components/ds/table.tsx` (D51): `TableCard` with a `TableTitleBar` (title, count pill, saved-view `ViewTabs`), one `TableToolbar` row (`ToolbarSearch`, a dashed filter menu or an `ActiveFilter` chip with ×, "Clear all"), a sunken header band with 11 px uppercase labels, fixed-layout 60 px rows where every cell stays on one line with an ellipsis, a violet-tint selected row with a 3 px violet edge, a quiet violet `RowAction` and a "More" menu that brightens on row hover, and a `TableFoot` count. Columns hide by the table's own width (container queries) rather than squeeze. Older screens still use the restyled shadcn `Table`. Tables scroll sideways inside their card below their minimum width.
- **Kit cards.** `DsCard` with `DsCardHead` (icon tile, one-line title, one-line subtitle, actions), `DsCardBody`, a sunken `DsCardFoot`, `ListRow`, `KvRow` and `CountPill`. `StatTile` is the figure tile: icon and label, the value, a one-line foot and an optional action pinned to the bottom, so tiles in a row match in height.
- **Page headers.** A page opens with its title only: no eyebrow and no description line under it. Actions, status and the Preview pill sit on the right of the title row. Screens show, they do not explain: avoid helper paragraphs and card subtitles that repeat what the content already makes clear.
- **Campaign desk.** The header has the business name, the role badge, a small **brand chip** (accent swatch, name, tick; links to the brand profile) once the profile is complete, and **Create campaign**. Below:
  - a compact sun-soft **setup strip** (title, "N of M", progress bar, one button) only while the brand profile is incomplete;
  - four **figure tiles** in one row on wide screens, two per row on medium screens;
  - the **next step** hero (bright violet, a sun "Your next step" pill and a sun button) beside the **upcoming occasion** card (date tile, "View calendar");
  - the **campaign table** across the full width (D51 table kit): views All / Needs review / Drafts, search, a stage filter, and columns Campaign (initial tile, name, product · Facebook Feed), Stage, Status, Objective, Updated and Next step, plus a row menu;
  - **Campaigns by step** (four kit cards, each a list of campaigns with their next step; two across, four on very wide screens) beside a 23 rem **rail** with the deep violet inspector, the team and the member's access. Below 1024 px of content width the rail drops under, two cards per row.
- **Campaign screens.** Each one opens with `CampaignHeader`: a stage-colored initial tile, the title and stage chip, the **step thread** and the next action in a sun-soft row. Tabs follow for Brief, Plan, Photos & ads, Review and Publish. The Photos & ads screens add a pill bar of sub-steps (product images, model, fitting, studio); done steps carry a tick and the current one is ink. In the step thread, done beads are violet with a tick on a violet line, the current bead is sun with a halo, and upcoming beads are dashed. Each bead has screen-reader text for its state.
- **Plan.** The idea is a deep violet card with a sun chip. Below it are audience, timing and budget. Timing phases are pastel blocks. Budget bars are sun yellow. The approve and ask-for-changes controls sit on a sticky charcoal decision bar.
- **Approval bars.** Every approval (G1 plan, G2 content, G3 publishing) ends on a deep violet bar: a sun icon tile, the title in panel ink, a checkbox for what the member confirms, and the `inverse` button. Large pictures and the text editor sit in charcoal `DecisionPanel`s beside white cards.
- **Prices and scores.** A billable button has a sun-soft `CostTag` beside it ("4 credits", "Free"). Review scores use `ScoreChip` ("8 / 10"): mint from 8, butter from 6, blush below; the number is always printed.
- **Charts.** Recharts 3 inside shadcn `chart`, drawn to the design system's chart specs (D52), with the pieces in `components/ds/chart.tsx`. One global filter bar (a `Segmented` 7D/14D/30D/90D control, a calendar range button, compare-with-previous, campaign) drives every chart on the screen. The current period is a 2 px `--chart-1` line over a faint area, the previous period a 2 px dashed `--chart-2` line; gridlines are solid `--chart-grid`, horizontal only; axis labels are 11 px muted; the last point carries its value. Above the plot, a `Legend` gives each series' total and the change chip; on hover, a crosshair and the `ChartTip` card. A Chart/Table switch in the card foot swaps the plot for a table, beside Download CSV. Items are compared with `RankedBars` (one colour, largest first); progress and pacing use the 8 px `Meter`. Sparklines are 30 px, 2 px, no area: mint for good news, rose for bad, violet when neither. Status colours are not reused for series. The filter bar holds only controls and stays on one line on laptop widths; the data freshness ("Updated today, 13:45", or "Last retrieved…" in red when stale) sits on the title row beside the Preview pill.
- **Preview screens.** A screen not yet connected to its API shows a small dashed **Preview · sample data** pill on its title row (`PreviewNotice`, labelled "Design preview"). Where the screen has designed states, the pill opens a menu of them (`?state=`). Remove the pill when the screen is wired.
- **Actions.** Each area has one filled violet button with a specific label ("Approve plan", "Open the plan"). Secondary actions use outline buttons, and tertiary actions use secondary or ghost. On deep violet panels, use the `inverse` (sun) or `panel-outline` variant. Buttons lead with a Lucide or AdAura icon. `Button loading` (or `loadingText`) swaps the icon for a spinner, disables the button and sets `aria-busy`; in server-action forms `SubmitButton` does this from `useFormStatus`, spinning only the button that was pressed.
- **Grids without gaps.** Cards in one row stretch to the same height (no `items-start`); `SectionCard` content grows to fill, actions sit at the bottom (`mt-auto`), and lists fill with `auto-rows-fr`. Use fixed column counts that divide the cards evenly (for example 2 then 3 columns, with the odd card spanning) and share one column template between stacked rows, so no card is left alone beside empty space.
- **Loading.** Every route has a `loading.tsx` with `PageSkeleton` (`components/app/skeletons.tsx`: header, stat, card, table and chart skeletons with a shimmer). Data that loads separately inside a page (desk overview, inspector and team; brand references) sits in its own `<Suspense>` boundary with a matching skeleton, so the rest of the page is usable first. Shimmer stops under reduced motion. Navigation never shows a spinner on the link: a route change moves at once to that route's skeleton. A page starts all its independent API reads together (React `cache()` loaders such as `getMe`, started before the first `await`). Visited pages are not kept in the browser: a plan or approval must always show the latest version, so every visit reads fresh data behind its skeleton. Client tabs (Brand profile, Performance measures) switch instantly with no request.
- **Brand profile.** The snapshot card on the left; on the right a horizontal tab bar (Essentials, Audience, Creative, Budget, Competitors) above one section card. A dot marks a tab with a missing required field. All profile fields stay mounted, so one **Save profile** posts every tab; a failed save opens the first tab with an error. `?tab=` deep-links a tab. Competitor references stream into their tab behind a skeleton.
- **Business switcher and settings.** AdAura draws its own switcher menu and Business settings page (`features/organization/`) over Clerk's organization hooks (`useOrganization`, `useOrganizationList`, `setActive`); Clerk's prebuilt organization widgets are not used in the workspace.
- **Icons.** Section headers use `IconTile`: a 36 px rounded square tinted with a stage pastel and holding an AdAura icon. Icons are decorative (`aria-hidden`) and always sit beside a word.
- **Forms.** Dropdowns are the themed Radix `Select`: `NativeSelect` keeps the `<select>`-style API and posts through a hidden native select, and `SelectField` adds option descriptions and an "Other" choice that reveals a text input (used where the API stores free text: fashion category, brand voice). Inputs use the right type (`email`, `number`, `url`). The brand budget is a stepped slider with a typed amount and presets; the primary market is a combobox over a bundled list of places (no external service); the accent colour has a picker, a fashion palette and colours read from a logo in the browser. In tests use `choose()` from `tests/e2e/support/select.ts`, not `selectOption`. Errors sit under the field with `aria-describedby`. Form-level messages use `FormMessage`.
- **Focus and motion.** Every interactive element gets a 2 px violet outline, with no halo. Inputs show a violet border and a soft violet ring. Animations are off under `prefers-reduced-motion`.

## Authentication and setup

Sign-in, sign-up and business setup use a split layout:

- **Left half:** the editorial photograph under a deep violet gradient (`bg-panel` behind it), the light wordmark, an extrabold headline and short points with sun checks. It is hidden below 1024 px, where the dark wordmark moves into the header.
- **Right half:** the heading and the Clerk form on the lilac page, in a 25 rem column. Clerk inputs and buttons are 44 px and `rounded-xl`, with a sun focus ring.

New accounts see a three-step tracker: violet beads for done steps and a sun bead for the current one. Brand onboarding has a deep violet step list (`bg-panel`; violet beads for done steps, the current step a white pill with a sun bead) beside a card with a sun progress bar. See the [auth shell](client/src/features/identity/auth-shell.tsx).

## Reviewing the theme

`client/tests/visual/capture.mjs` signs in as the Playwright fixture owner and saves a full-page screenshot of every screen. Add `CAPTURE_MOBILE=1` for a 390 px viewport. It needs the stub API and a client pointed at it; see the [client README section](README.md#validate-the-scaffold).

## Maintaining the theme

When a shared visual decision changes, update this file in the same change: the token, its value, its purpose and a representative screen. The [UI contract](docs/agent/UI-CONTRACT.md) covers screen behavior and acceptance checks.
