# Adaura: requirements-led premium redesign

Updated 21 October 2026. Deliverable: a desktop web design prototype, thirteen redesigned source screens, two additional workflow screens, and five supplementary states. Original files remain unchanged.

## Implemented design · 25 November 2026

The current prototype uses the approved Campaign Desk layout and Creative Studio palette. The six design references in `design-review/campaign-desk-studio/` guide the visual hierarchy. The field, validation and workflow requirements below govern the contents of each screen. The thirteen original mapped routes and the separate model-selection and fitting stages retain their URLs.

Onboarding now collects brand essentials, audience, creative direction, and budget/references across four skippable steps. Brand profile edits the same saved fields. The desk puts campaign selection and its next action first, with the previous decision queue, calendar, reporting and background-job entry below. The studio retains all three visual treatments, aspect ratios, three copy versions, optional copy fields, scores and version history. The review and publishing screens retain separate user approvals. The historical revision notes below describe earlier visual systems.

### Coverage verification

The original browser inventory in `tools/qa/finish-baseline.json` was compared with the 13 mapped routes for action identifiers, link destinations and selection options. The former welcome links are available via the four-step setup and dashboard. The three visual-treatment choices now use a select in the shared brand form. All original category options are available, and the form still offers exactly three competitor URLs.

An additional browser comparison sampled 40 workspace and dialog states across all 15 routes, including fitting prerequisites, completed fitting, skipped setup, model uploads and failed publishing. It checked 899 rendered control occurrences, including repeated navigation, against an intermediate working copy. No compared control disappeared or became newly hidden. Separately, the interaction tests exercise model selection, fitting invalidation, content approval, publication recovery, brand data persistence, and Campaign Desk filtering and selection.

## Source review and precedence

Reviewed the scope from its introduction, objectives and scope through all ten modules, all ten limitations, the technology plan and revision notes. Reviewed all 135 numbered functional requirements in `Finalized_FRs.md` and the corresponding DOCX. The numbering skips FR-104 in the source; this deliverable preserves that numbering. Visually inspected all thirteen original PNG screens; the original screen PDF also has thirteen pages.

The scope PDF has 27 pages. Both its PDF text and Markdown contain 55 FE feature clauses and the ten LI constraints. The Markdown provides the working transcription; original PDF/DOCX files remain authoritative source artifacts. Inline drafting notes such as “must rewrite”, “optional” and “Must review” remain unresolved source notes, not approved new features.

When the prototypes conflict with the finalized requirements, the finalized requirements determine the design. When an interaction is not fully specified, it is identified below as a design assumption. This is a visual and interaction specification, not a completed production application or a claim of implementing every backend requirement.

## Scope decisions

| Topic | Design decision | Source basis |
|---|---|---|
| Intended user | Small and medium fashion businesses, with a premium interface that remains approachable to non-marketers | Scope §§1–6; LI-1 |
| Device | Desktop/laptop web app; responsive laptop layouts | Scope §6 |
| Integration | Meta advertising only; Facebook and Instagram are placements within Meta | FR-007, 026, 075, 092 |
| Creative format | Single-image feed advertisements; no video, Reels editor or carousel publisher | FR-047, 063–065, 075 |
| Automation | Agents propose and prepare. Users review strategy, content and final submission | Scope §§3,6; FR-074, 114, 118 |
| Brand context | Saved profile informs future campaigns; completed campaigns retain their original context | FR-018–020 |
| Competitors | At most three public website references; retrieval failure never blocks planning | FR-021–023 |
| Scoring | Quality and occasion fit use 1–10, with explanations and one prioritized recommendation per item | FR-040, 070–073 |
| Policy checking | Advisory; no promise of Meta approval or quantified compliance guarantees | FR-069; LI-5–6 |
| Reporting | Periodic retrieval with timestamp and date range; unavailable is not zero | FR-092–103; LI-7 |
| Budget optimization | No cross-platform redistribution suggestion when only one supported platform is available | FR-113–114; LI-10 |
| Billing | Paddle test-mode handoff, monthly credits, campaign slots and connection limits | FR-124–136; LI-9 |

Removed the originals’ Shopify/store-connected claims, attributed revenue, average order value, pixel-verification claims, abandoned-cart retargeting assumptions, guaranteed ROAS forecasts, unsubstantiated performance comparisons with other merchants, SOC 2 badges, “compliance guarantee”, and plan upsells for unsupported white-label, custom API, multibrand or success-manager services.

## Screen-by-screen redesign

### 01 — Authentication

Original: `visily-authentication.png` → `screens/01-authentication.png`.

Replaces the floating generic login card with an editorial fashion introduction and a focused sign-in form. Create-account, password visibility, password reset and Google handoff are demonstrated. No backend provider name, certificate claim or plaintext password appears in the interface. Credentials are not sent or persisted by this prototype.

Requirements: FR-001–003. Team membership and roles continue in screen 10. Authentication, session expiry, authorization and secure storage remain server/identity-provider implementation work.

### 02 — Welcome and onboarding

Original: `visily-onboarding.png` → `screens/02-onboarding.png`.

Separates the welcome/orientation experience from the full brand form. Three understandable steps explain brand context, optional references and advertising-account connection. Users can save and finish later. Fashion imagery replaces the unrelated phone illustration.

Requirements: FR-016, 031; scope module 2. Initial onboarding is not presented as proof of an already connected Meta account.

### 03 — Business and brand profile

Original: `visily-initial-business-&-brand-profile-setup.png` → `screens/03-brand-profile.png`.

Organizes the form into brand essentials, voice/visual direction, and budget/competitor context. Includes product description, audience, language, visual treatment, palette and approximate monthly advertising budget. Exactly three optional competitor fields. A persistent brand snapshot explains where the context goes; a clear notice states changes affect future campaigns.

Requirements: FR-017–023. Palette is a representation of visual preferences. The prototype does not claim automatic extraction or private model training. Public competitor retrieval and stored context are backend responsibilities.

### 04 — Workspace overview

Original: `visily-overview.png` → `screens/04-overview.png`.

Provides a hierarchy of upcoming opportunity, campaign health, approvals and centralized campaign list. Uses reach, spend and clicks instead of unsupported ecommerce revenue. Includes search, lifecycle badges, account mappings and a reporting timestamp. No quick-approve button bypasses content review.

Requirements: FR-085, 087–091, 120–123. Campaign detail/reuse and background work are described in the handoff section. Sample chart paths are illustrative rather than a downloaded metric series.

### 05 — Guided campaign brief

Original: `visily-campaign-brief-&-plan-approval.png` → `screens/05-campaign-brief.png`.

Balances a compact input column with an editable strategy proposal. Objective, product, occasion and images feed audience, supported placements, tone, timeline, cadence and budget allocation. Unsupported video placements and speculative sales promises are removed. Upload selection, regeneration status, draft saving and budget editing are demonstrated locally.

Requirements: FR-024–031, 041; optional FR-032 is not a separate fast-launch commitment. Traffic is the sample objective; alternative supported objectives depend on the eventual Meta configuration.

### 06 — Expanded campaign plan approval

Original: `visily-campaign-brief-&-plan-approval-1.png` → `screens/06-plan-approval.png`.

The second original is an alternate arrangement of the same campaign step, not another module. The redesign makes it a useful expanded review: audience/placements, timing/narrative, and budget/boundaries. The first explicit gate confirms strategy before moving to creative work.

Requirements: FR-026–030, 118. Instagram/Facebook allocation is a planning split within Meta, not cross-platform automation. Cadence describes creative deployment planning, not an additional organic social scheduler.

### 06a — Fashion model: own upload or AI generation

New screen: `screens/06a-fashion-model.png`. Alternate own-model upload state: `screens/16-model-upload.png`.

After plan approval, the user chooses a model source. Own-model upload shows a local preview and replace/remove controls. The AI route captures appearance, pose and a model-direction prompt, simulates generation, and requires explicit selection of the generated model. A neutral-clothing model reference makes clear that campaign-product application comes later. A missing selection disables continuation.

Basis: the user's 21 October clarification explicitly requires own-model upload OR AI-model generation. FR-043 supports AI fashion-model presentation; FR-041–042 describe product input and resulting promotional visuals. The finalized source does not separately number the own-model upload or fitting stage, so these are traced to the clarification without inventing requirement IDs.

### 06b — Separate product-to-model fitting

New screen: `screens/06b-product-fitting.png`. Input-only state: `screens/17-fitting-inputs.png`.

The selected model and fashion-product image remain distinct inputs. A product uploaded in the brief is reused; users can replace it here or choose the illustrative garment sample. Optional fitting notes describe details to preserve. Fitting remains disabled until both inputs exist. A simulated job produces a clearly labeled sample result with garment-review prompts, regeneration and an explicit “Use fitting & continue” action. The selected fitting is then referenced in the creative studio.

Changing/removing the model or product clears the fit and content/submission approvals. Studio and review links cannot bypass the fitting selection. Existing URLs and all unrelated campaign modules are preserved. Actual AI-model generation, product transformation, durable jobs and original-file storage remain production work; the browser only stores resized image previews and mock-job selections.

### 07 — Visual and copy co-creation

Original: `visily-visual-&-copy-co-creation.png` → `screens/07-creative-studio.png`.

The studio now receives the explicitly selected product fitting, shows its model/product provenance, and links back to fitting. Creates a coherent shared studio: two illustrative AI visual variants and one clearly labeled crop study, selection states, treatment/ratio controls, saved brand context, copy versions, editable headline/caption, CTA, destination, optional promotional text and product description. Version restoration and insufficient-credit state are demonstrated. Fine garment details must be checked against the input product.

Requirements: FR-041–062. Content shown is assumed to have passed automated pre-check. Scores are available before human selection; full reasons and recommendations appear in screen 08. Actual generation, contextual prompting, asset resizing and a durable version history require backend integration. The crop study is not falsely labeled as an independently generated image.

### 08 — Content review and pre-check approval

Original: `visily-content-review-&-pre-check-approval.png` → `screens/08-content-review.png`.

Shows visual and copy side by side, each with a 1–10 score, explanation and one prioritized suggestion. The right panel checks brand consistency, format fit, occasion fit and advisory policy concerns. Accept/reject decisions are distinct. Accepting an improvement sends the revision through the studio/review loop; it does not silently approve changed content.

Requirements: FR-040, 063–074, 118. Content review is separate from final platform authorization. Native format/file validation occurs before submission. No compliance or profitability guarantee.

### 09 — Native preview, scheduling and publishing

Original: `visily-native-ad-preview,-scheduling...publishing.png` → `screens/09-publishing.png`.

Places a native-style feed preview beside destination, validations, schedule, account timezone and explicit authorization. Submission remains disabled until content has been approved and the final authorization box is checked. A separate confirmation dialog leads to a simulated upload timeout, retaining sample external IDs and enabling a failed-step retry. Success becomes platform review, not instant active delivery.

Requirements: FR-075–086. The native preview is approximate. Production scheduling must translate in account timezone. Actual pixel validation and payment-method verification are not claimed. Screenshot 14 supplements this view with the partial-failure state.

### 10 — Advertising accounts and team

Original: `visily-connected-advertising-accounts...ermissions.png` → `screens/10-accounts-team.png`.

Rebuilds the malformed account/team tables with clear identities, external account IDs, currency/timezone, status, permissions and actions. Expired authorization blocks that account. Includes discovery/selection, reconnection, disconnection and proposed team role controls.

Requirements: FR-004–015. Admin/Editor/Analyst are proposed role defaults retained from the originals; exact permission rules need approval during implementation. No invitation email is sent. Security enforcement must happen on the server, not only by hiding buttons.

### 11 — Occasion calendar

Original: `visily-occasion-calendar.png` → `screens/11-occasion-calendar.png`.

Replaces a dated occasion list with a usable month grid, campaign preparation dates, custom launch date, regional filter and timing plan. “Autumn edit launch” is explicitly a custom event, not an invented public holiday. Lunar-event date estimation/adjustment appears in a dialog, labeled illustrative and subject to regional confirmation. Includes hashtags and 14-day notification context.

Requirements: FR-033–040. Calendar reference date is 20 October 2026 in Asia/Karachi. The custom occasion on 30 October is ten days away. Regional holiday catalogs and lunar-date calculation are not implemented in this visual demo.

### 12 — Performance and optimization

Original: `visily-performance-tracking-&-optimization-hub.png` → `screens/12-performance.png`.

Leads with impressions, reach, clicks and spend, then explains the creative decline with evidence: CTR 2.2% → 1.3%, a 40.9% decline against the prior seven days. A 25% trigger is an illustrative configuration, not an approved requirement constant. Shows CTR/CPC/CPM, creative comparisons, unavailable metrics, date filtering and retrieval time. Replacement content returns to studio and human review.

Requirements: FR-092–114. Based on the sample totals: CTR = 1,180 / 48,210 = 2.45%; CPC = 28,500 / 1,180 = PKR 24.15; CPM = 28,500 / 48,210 × 1,000 = PKR 591.16. Placement metrics are illustrative. No sales/ROI/ROAS estimate is fabricated without attribution data. Cross-platform budget redistribution is unavailable because comparable multi-platform data is absent; it would require explicit approval if supported later.

### 13 — Subscription, credit usage and billing

Original: `visily-subscription,-credit-usage-&-billing.png` → `screens/13-billing.png`.

Prioritizes current plan, renewal/payment status and all three limits: generation credits, campaign slots and connected accounts. Plan cards differ by those scope-approved allowances. Paddle portal, plan checkout and credit top-up are handoff previews. Insufficient credits blocks billable generation; it does not claim that already running ads automatically pause.

Requirements: FR-124–136. Prices and quotas are illustrative, not approved commercial terms. Paddle is in test mode; credits/plan activation must follow confirmed payment and webhook reconciliation. Screenshot 15 supplements this view with the failed-renewal read-only state.

## Implementation handoff: things a screen cannot implement

| Requirement group | Needed production behavior |
|---|---|
| FR-001–015 | Real identity provider, tenancy, sessions, authorization, OAuth callbacks, eligible-account discovery, token storage/refresh and API permission checks |
| FR-018, 020, 022–023 | Persist versioned brand context; retrieve only public competitor context; tolerate unavailable websites |
| FR-025–030, 041–062 | Real planning/generation providers, file uploads, contextual prompts, multilingual copy, promotion overlays, variant history, restoration and credit accounting |
| FR-063–069 | Prepare supported files; verify actual dimensions, size/type/limits; review each version before showing it; distinguish advisory checks from platform policy decisions |
| FR-074–086 | Persist approval of a specific immutable content version; revoke it on edits; store actual external IDs; idempotent retry; account-timezone conversion; platform lifecycle reconciliation |
| FR-087–091 | Campaign detail view should expose configuration, mapping and generated-content history. Provide permitted edits and “Reuse as new draft”; never carry approval over to the new campaign |
| FR-092–114 | Periodic insights ingestion, timestamped metric records, safe division for derived metrics, unavailable states, configurable comparison/threshold, evidence summaries and approved optimization |
| FR-115–123 | Persist campaign/workflow state, pass versioned outputs between stages, stop at human gates, run async jobs, retry recoverable failures, notify completion/failure |
| FR-124–136 | Paddle sandbox checkout, verified webhooks, payment-confirmed activation/credits, monthly allowances, enforced quotas, read-only renewal failure and portal handoff |

FR-032 remains optional and is not required to navigate the prototype. FR-062 remains marked for review in the source; the UI demonstrates version restoration without resolving the source’s wording. FR-076 remains marked optional. FR-104 is absent from the source. Suggested future wording changes are not silently applied to the user's documents.

## Visual system

Warm enterprise utility with a restrained fashion-editorial layer. Neutral light navigation and canvas, clean white surfaces, visible borders, emerald actions and small antique-gold accents. Sans-serif UI with serif editorial headings reserved for welcome and campaign ideas. Generous spacing creates hierarchy without inflated decoration.

| Token | Value / use |
|---|---|
| Ink | `#18181B` |
| Secondary text | `#71717A` |
| Navigation | `#F6F7F8` neutral sidebar |
| Primary action | `#176B50` |
| Canvas | `#FAFAFA` |
| Surface | `#FFFFFF` |
| Border | `#DFE3E6` card border; `#BDC5CD` input border |
| Gold | `#B18D4B`, decorative or progress accents |
| Amber | `#895100`, pending/recoverable attention |
| Error | `#A8322D` |
| UI type | Inter Variable, locally bundled under SIL OFL 1.1 |
| Editorial type | Inter; the same family is used for UI and screen headings |
| Radius | Cards 12 px; controls 6 px; compact 5 px status badges |
| Spacing | 4/8/12/16/20/24/32/40 px rhythm |
| Workspace shell | 238 px navigation, 72 px top bar, 34 px horizontal content inset |
| Capture | 1600 px desktop canvas at 1.5× raster scale; full-height PNG |

Consistent text labels accompany status colors. Inputs have labels, password entry is masked, dialogs support native Escape dismissal, icons on standalone controls have accessible names, keyboard focus is visible, and approval actions are gated. A production accessibility audit is still needed; this is not an accessibility certification.

## Prototype boundaries

This is editable HTML/CSS/JavaScript with local sample state and illustrative assets. Real sign-in, scraping, generation, notifications, role enforcement, payments, Meta connections, submission and reporting are not connected. Some controls demonstrate selection or a handoff without a data service. The prototype intentionally sends no messages and performs no external transactions.

Generated imagery was created with the built-in image-generation tool. Prompt set and asset paths are recorded in `assets-and-prompts.md`. The images illustrate a fashion brand; they are not supplied product photographs or a guarantee of product fidelity. Native screen text is rendered from HTML rather than baked into generated UI images.


## Interface refinement v2

Updated across all thirteen screens in response to the request for stronger borders, contrast, elevated cards, clearer hierarchy and better layouts. `design-system.css` is the current theme layer over the original structural stylesheet.

- Dark emerald navigation with a contrasting mint active item.
- White cards on a distinct neutral-green canvas, visible borders, subtle card shadows and stronger elevation for decision panels, dialogs and the selected plan.
- Stronger control borders and focus rings; larger labels and darker secondary text. Primary text on white has 14.48:1 contrast; secondary text 6.24:1; secondary text on the canvas 5.51:1; white text on the solid primary token 6.98:1; input borders on white 3.28:1. These are token-pair measurements, not a full accessibility certification.
- Short task-oriented page headings, section icons, tinted table headers, clearer row separators and framed workflow steps.
- Large selected-creative preview with a compact vertical variant rail.
- Review cards size to their content; dashboard cards align along a common baseline; plan buttons align within the comparison grid.
- Semantic status colors: green for ready/active, amber for attention, red for errors, gold for occasion/brand accents.

All campaign content, scope restrictions, human approval gates and simulated integration boundaries are preserved. Existing interaction checks passed, together with laptop layout checks at 1280, 1440 and 1600 pixels. High-resolution PNGs, contact sheet and the consolidated PDF were regenerated using the v2 theme.


## Final visual revision v3

A strictly visual finish: cleaner neutral canvas, crisp neutral borders, flat emerald primary actions, softer layered elevation, refined corner treatments and status pills. The same imagery, copy, controls, workflows and screen structures remain in place. The v2 design choices remain underneath this finish; current colors are in the token table above and the final block in `design-system.css`.

Layout preservation was verified against the preceding revision on all thirteen screens at both 1280 and 1600 pixels (26 comparisons). Every recorded element bounding box and control definition was identical. The SHA-256 hash of `app.js` is unchanged. This revision does not change feature logic, layout geometry, spacing or font metrics. See `final-revision-qa.json`.


## Enterprise component revision v4 (21 October 2026)

This revision supersedes the v2/v3 visual treatments above. The previous multi-layer theme was replaced with one coherent component stylesheet. It follows the card/header/content structure, neutral surface hierarchy, restrained borders and elevation, and primary/outline/ghost control distinctions documented by shadcn/ui. It adapts those patterns to the existing HTML prototype; React components were not introduced.

Reference sources consulted:

- [shadcn dashboard and sidebar blocks](https://ui.shadcn.com/blocks)
- [shadcn Card](https://ui.shadcn.com/docs/components/card), [Button](https://ui.shadcn.com/docs/components/button), [Input](https://ui.shadcn.com/docs/components/input)
- [Inter, by Rasmus Andersson](https://rsms.me/inter/)

The application now uses Inter Variable for the interface, including controls, tables, headings, navigation and dialogs. Inter is loaded from a local WOFF2 file, with its license retained. Static 400/600 font instances derived from that same file are used for PDF titles and captions.

Component changes: neutral light sidebar/top bar; white bordered cards with a small neutral shadow; clear section titles with unboxed line icons; precise inputs and focus rings; consistent primary, outline and ghost buttons; compact semantic badges; neutral table headers/dividers; shared alert/dialog treatment. Decorative colored metric borders and repeated ornamental mini graphs were removed; the actual data charts remain. Emerald is reserved for primary actions, selection and meaningful status.

Application logic and control definitions are unchanged across all thirteen screens. Layout composition, navigation destinations, content, data, approval gates and supported features remain the same. Font metrics and component sizing were intentionally improved for Inter, so the earlier v3 claim of pixel-identical bounding boxes does not apply to this revision. Inter loaded successfully on all thirteen screens, and the existing interaction and laptop-width checks passed. Current verification is in `enterprise-ui-qa.json`, `visual-qa.json`, and `interaction-qa.json`.


## Model and fitting workflow revision v5 (21 October 2026)

The user's explicit clarification takes precedence over the earlier visual-only preservation constraint: two new campaign stages were required. The order is Brief & plan → Fashion model → Product fitting → Creative studio → Content review → Publish. Original source documents are unchanged.

The primary design set now has fifteen screens. Four supplementary states cover publishing recovery, billing read-only access, own-model upload and fitting inputs. The PDF includes a linked cover and nineteen screen/state pages. Current interaction and visual reports supersede earlier v3/v4 logic-preservation reports for this feature revision.

JPG/PNG previews are decoded locally, checked against a 10 MB file cap, resized to at most 900 px and stored with the demo state. In a multi-image brief selection, the first image is used as the fitting reference. No file is sent to an external service. The new model-generation and fitting previews have no credit charge; pricing/quotas for those production operations are not specified by this design. Simulated in-progress jobs safely return to an uncompleted state after reload rather than claiming real completion.

Two project-bound image assets illustrate separate inputs: `assets/model-neutral-studio.png` (neutral base model) and `assets/emerald-product-flatlay.png` (garment reference). Built-in image-generation prompts are retained in `model-flow-image-prompts.md`. Existing `assets/emerald-studio.png` illustrates the result; it is not a live transformation of a visitor's uploads.


## Final interface polish v6 (21 October 2026)

This revision preserves the six-stage campaign workflow and all supported modules. It replaces the neutral sidebar with the primary emerald surface, using a light active navigation item and high-contrast text. The user can collapse the sidebar without re-rendering the page or losing unsaved form values; the preference survives hash navigation and reloads. Narrow screens use a dismissible navigation overlay.

An original vector AdAura identity replaces the triangle/star placeholder. The mark combines an A silhouette, a curved ribbon crossbar and an open aura arc. All wordmark glyphs are actual outlines derived from the locally licensed Inter SemiBold font; the SVG masters need no font download. See `../assets/adaura-logo-dark.svg`, `../assets/adaura-logo-light.svg`, and the monochrome variant. `tools/make_brand.py` records the reproducible artwork construction.

Cards now use consistent border separation and restrained elevation, with stronger heading hierarchy, aligned controls and more distinct selected states. Emerald remains the action/selection color; neutral surfaces and champagne accents keep dense screens readable. Shared header icons were removed where they added decoration without meaning. Repeated slogans and AI/prototype narration were shortened; actual AI source controls, garment accuracy guidance, approval gates and publishing/billing boundaries remain. A single header Prototype control provides the full simulation explanation.

The final export set includes fifteen primary screens and five supporting states, including collapsed navigation. The PDF contains a brand cover plus twenty screen/state pages. Earlier visual-only preservation and neutral-navigation notes above are historical. Current verification is recorded in `ui-polish-qa.json`, `visual-qa.json`, `interaction-qa.json`, and `pdf-qa.json`.


## Workspace surface finish (21 October 2026)

This visual-only update refines the main workspace container with an inset, rounded canvas, soft border, responsive gutters and a barely tinted background. Card elevation combines a short neutral contact shadow with offset emerald/champagne ambient shadows. The color stays beneath the surface instead of appearing as a large glow. A small amount of shading distinguishes the campaign banner, workflow bar, footer actions, selected model/fitting controls and current billing plan. Text, controls, screen order, approval gates, avatars, solid navigation glyphs and campaign logic are unchanged. Current all-screen verification remains in `ui-polish-qa.json` and `visual-qa.json`; screenshots and the consolidated review PDF reflect this finish.
