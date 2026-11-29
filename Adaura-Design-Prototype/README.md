# Adaura premium design collection

Open **index.html** in a browser to explore the screen gallery and clickable prototype. It works locally without installing dependencies or connecting any service.

## Deliverables

- `screens/01-…` through `screens/13-…`: all thirteen redesigned source screens, high-resolution full-page PNGs.
- `screens/06a-fashion-model.png` and `screens/06b-product-fitting.png`: new model-selection and separate fitting stages.
- `screens/16-model-upload.png` and `screens/17-fitting-inputs.png`: alternate upload and fitting-input states.
- `screens/14-publishing-recovery.png`: supplementary partial-submission failure state.
- `screens/15-billing-read-only.png`: supplementary failed-renewal state.
- `Adaura-design-contact-sheet.png`: visual overview of the fifteen primary designs.
- `Adaura-Premium-Screens.pdf`: consolidated screen review document.
- `docs/requirements-and-design.md`: source analysis, one-to-one screen mapping, scope decisions, requirements traceability, design tokens and implementation boundaries.
- `docs/assets-and-prompts.md`: generated-image prompts and asset provenance.
- `docs/visual-qa.json` and `docs/interaction-qa.json`: recorded browser checks.
- `styles.css`, `design-system.css`, `app.js`, `assets/`: editable design source.

## Demo journey

Authentication → optional four-step brand setup → dashboard → campaign brief → expanded plan approval → fashion-model upload / AI generation → separate product fitting → creative selection → content review → scheduling/authorization → simulated submission failure → retry → platform review.

Brand setup asks for a name, category, product description, audience and primary market. Creative direction, budget and competitor references are optional. Skip at any step and resume from the dashboard, or edit the same details under Brand profile.

Start from the gallery or use the sidebar and the screen selector at the bottom of each workspace screen. Some controls open explanatory handoff previews; all data and integrations are simulated. Form samples, resized image previews, selected model, product, fitting and approval state use local browser storage. Use **Reset demo** on the gallery to restore the default state. No credentials are stored.

The calendar and campaign dates use 20 October 2026 as the design reference date. All performance numbers, prices, plan allowances and campaign content are illustrative. Full production requirements such as secure sessions, real generation, OAuth, durable jobs and Paddle webhooks remain implementation work.

## Editing and rendering

Edit `app.js` for screen content and the seven-day sample click series. `styles.css` defines the base layout and `design-system.css` defines the visual system. The prototype uses locally bundled Instrument Sans, an aubergine collapsible sidebar, lilac selection states, and campaign imagery from the existing asset library.

`tools/render.mjs` uses the installed Codex Playwright/Sharp runtime and Chrome to regenerate all PNGs and the contact sheet. `tools/verify.mjs` checks both model routes, upload validation/persistence, separate fitting, approval invalidation, publishing retry and credit limits. Paths in these helpers reflect this Windows workspace. The browser prototype itself has no runtime dependencies.

Original source documents and prototype images have not been modified. This is a local design handoff, with no public deployment.

## Current enterprise design system

- Instrument Sans is bundled under the SIL Open Font License in `assets/InstrumentSans-LICENSE.txt`.
- The Campaign Desk pairs a searchable, filterable campaign table with a selected-campaign inspector. Campaign forms and reporting use white work areas, plum detail panels, and lilac primary actions. Navigation and actions use the same outline icon family.
- Overview and Performance share a chart with daily points, a numbered click axis, and keyboard-accessible placement details. The sample series sum to the displayed 1,180 clicks.
- Reporting references include [Google Ads Overview](https://support.google.com/google-ads/answer/7321090) and [LinkedIn Campaign Manager](https://www.linkedin.com/help/linkedin/answer/a447152).

## Model and fitting revision — 21 October 2026

The six-stage campaign journey is now **Brief & plan → Fashion model → Product fitting → Creative studio → Content review → Publish**. Existing screen URLs remain stable. New routes are `#06a-fashion-model` and `#06b-product-fitting`.

Users can upload a model photo or enter model direction and generate/select the illustrative AI sample. Product images from the brief carry forward; a separate product image can also be supplied in the fitting screen. Neither input alone enables fitting. The result must be selected before studio/review becomes available. Changing/removing either input clears the fitting and downstream publishing approvals.

Uploads are JPG/PNG, limited to 10 MB per file, resized to a 900 px preview for local storage. From a multi-image brief selection, the first image is the fitting reference. Generation and fitting jobs are simulated and do not deduct credits; no real AI or upload service is called. The original credit guard remains on billable studio-generation previews.

The new neutral-model and garment reference PNGs, created with the built-in image-generation tool, are in `assets/model-neutral-studio.png` and `assets/emerald-product-flatlay.png`. Their final prompts and reference roles are recorded in `docs/model-flow-image-prompts.md`.


## Final UI polish — 21 October 2026

The workspace sidebar can be collapsed with the top-bar control or the control beside the logo. Its preference persists separately from campaign data and keeps unsaved form entries intact. At small widths it opens over the workspace and closes through the backdrop. Icon links keep their accessible names in compact mode. `interface.js` owns these shared navigation behaviors.

Repeated marketing slogans and AI/prototype explanations have been shortened. Essential AI-source choices, accuracy checks and approval requirements remain. The header’s **Prototype** button explains all simulated operations in one place.

The outlined, font-independent SVG logo combines an A monogram, a curved ribbon crossbar and an open aura arc. Dark, reversed and monochrome SVG masters, PNGs and a preview are in `assets/`; an accompanying brand pack is in `../AdAura Branding/`. The same identity is used by navigation, authentication, onboarding, the screen library and browser favicon.

Current checks: `docs/ui-polish-qa.json` (6 navigation/interface checks, 60 all-screen layout comparisons); `docs/interaction-qa.json` (24 campaign-flow checks); `docs/visual-qa.json` (15 primary screens). The consolidated PDF has 21 pages including five supporting states, with the collapsed navigation in `screens/18-sidebar-collapsed.png`.


## Photo avatars

User/profile/team avatars now display locally bundled photos consistently across the prototype. The workspace and sponsored ad preview share the Zariya fashion image. Avatar sources are recorded in `assets/avatars/README.md`; the prototype has no remote image dependency.
