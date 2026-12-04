# AdAura design theme

AdAura pairs a campaign desk with a fashion studio. Give merchants a light work surface for comparing campaigns, editing fields and reviewing visuals. Use a dark plum panel for the selected campaign, its details and the next action. Product photography carries the brand and character of each campaign.

On the **Campaign Desk**, selecting a row updates the inspector beside the table. In **Creative Studio**, garment variants sit together on the left while the copy editor occupies the right. Use these two screens as the starting point for new views. [Campaign Desk](Adaura-Design-Prototype/screens/04-overview.png) · [Creative Studio](Adaura-Design-Prototype/screens/07-creative-studio.png)

## Color palette

| Role | Prototype value | Where to use it |
| --- | --- | --- |
| Canvas / surface | `--canvas` **#F8F7F6** / white **#FFFFFF** | Warm page background, white cards, forms and top bar |
| Navigation / primary action | `--plum` **#282331** | Sidebar and primary buttons on light surfaces, with light text |
| Detail panel | `--plum-panel` **#30283B** | Campaign Desk inspector. Studio uses **#302B3B** with a **#E6D8FC** primary button |
| Selection | `--lilac` **#EADCF9** | Current navigation item and completed step markers |
| Accent | `--violet` **#714C9F** | Current workflow step, checkboxes and radio controls |
| Text | `--ink` **#26212D** / `--muted` **#625B69** | Headings and values / secondary labels and helper text |
| Dividers | `--line` **#DEDBE2** | Card edges, section boundaries and the top-bar border |

## Typography and spacing

Use the bundled **Instrument Sans** for headings, controls and data, with Inter and system sans-serif fallbacks. Page titles scale from **29 to 43 px** at weight **650**. Standard card headings scale from **16 to 21 px**. Use **14 px** for form labels and inputs and **12 px** for supporting details. Use tabular numerals when campaign amounts line up in a column.

Give work areas **20–34 px** of desktop padding. Standard cards have an **11 px** radius, a thin border and a faint shadow. Buttons have an **8 px** radius. Separate groups of fields with space and headings, and use fine dividers between dense table rows.

## Components and interactions

- **Navigation.** Use the light AdAura wordmark on plum, the dark wordmark on white and the symbol in the collapsed rail. Pair outline icons with labels. At desktop widths the sidebar is 236 px wide and collapses to 70 px. At 1020 px and below, the Desk inspector moves beneath the table. At 700 px and below, navigation opens as a dismissible drawer.
- **Actions and selection.** Give the next action a filled button with a specific label such as “Review selected content.” Use outlined buttons for secondary actions. The selected campaign row has a pale lilac fill and a violet leading edge. A selected creative has a border and a checkmark.
- **Status and focus.** Pair green, amber and red badges with explicit labels such as “Active” or “Awaiting approval.” Show a visible keyboard focus ring. The shared outline is 2 px **#8257AA** with a 3 px offset. Preserve accessible icon names in the collapsed rail and respect reduced-motion preferences.
- **Photography.** Use close crops for campaign thumbnails and portrait images for comparing creative variants. In the fitting view, contain the image so the merchant can inspect the garment from neckline to hem. [Product fitting](Adaura-Design-Prototype/screens/06b-product-fitting.png)

## Authentication and setup

Sign-in, sign-up and business setup use a two-column layout. The left half holds the editorial photograph under a plum gradient, with the light wordmark, a large headline and short supporting points. The right half holds the form directly on the canvas, with no card. The column is 25 rem wide and the page heading comes from AdAura, not Clerk. Clerk inputs and buttons are 44 px high with an 8 px radius. Below 960 px the photograph is hidden and the dark wordmark moves into the header. New accounts see a three-step tracker: a 3 px bar above each step, violet for the current step, lilac with a check for completed steps and the divider colour for upcoming ones. [Auth shell](client/src/features/identity/auth-shell.tsx)

## Maintaining the theme

Update this file in the same change as a shared visual decision. Record the value, its purpose and a representative screen. The active palette is in the final “Approved Campaign Desk palette” block of the [shared stylesheet](Adaura-Design-Prototype/design-system.css). The [Desk layout](Adaura-Design-Prototype/desk.css), [campaign views](Adaura-Design-Prototype/campaign-views.css) and [supporting views](Adaura-Design-Prototype/supporting-views.css) supply screen-specific treatments. The [UI contract](docs/agent/UI-CONTRACT.md) covers screen behavior and acceptance checks.
