# UI redesign plan: from generic SaaS to an editorial fashion workspace

**Status:** proposed, 11 December 2026. Waiting for the owner to pick a direction (A is recommended). No code has changed for this plan.
**Supersedes:** the visual parts of D47 (the violet shadcn theme) and the visual direction in [the P3 UI plan](2026-12-10-p3-ui-generation-and-shell.md). D47's technical choice stays: shadcn/ui on Tailwind CSS v4, native form controls.
**Mockups:** the [AdAura redesign directions canvas](https://claude.ai/artifact/Kx7Ro4mWJ1dG4mAnEZKmKT) (private to the owner until shared): A · Atelier (desk and plan approval), B · Guided studio (home), C · Bold boutique (desk), and, added the same day, D · Lawn print, E · Moodboard studio, F · Night atelier and G · Quiet minimal (desks); in a third round, an expanded E (desk and a campaign board) and H · Tailor's sketchbook, I · Fashion magazine and J · Pastel lawn (desks).

## 1. Why redesign

The owner does not like the current look. Reviewing it against the research below, the reasons are concrete:

- **It looks like every AI SaaS.** Violet primary, cool grey canvas, KPI cards and a dark sidebar are the default shadcn dashboard. Nothing says *fashion* or *Pakistan*, and nothing distinguishes AdAura from a generic analytics tool.
- **There is no photography inside the workspace.** The product's raw material is a product photo, yet campaigns appear as text rows. Merchants recognise their collections by sight, not by name.
- **Too many boxes of equal weight.** The desk shows KPI cards, a setup card, a table, a dark inspector, an occasion card, a capability card and a team card. Nothing tells a first-time merchant what to do *now*.
- **Dashboard language.** "Campaigns at a glance", "inspector", "stage" and status badges read like Meta Ads Manager, which is exactly the tool this audience finds hard.

## 2. UX research summary

| Finding | Evidence | What it means for the UI |
| --- | --- | --- |
| Small Pakistani fashion businesses sell mainly through Facebook and Instagram pages, and adoption of social commerce is held back by know-how more than intent. | Ashiq (2025), case study of small fashion businesses in Pakistan; SZABIST study of SME social-media barriers. | Speak plainly, explain each step, never assume ad expertise. |
| Skills and knowledge are the most consistent barrier; evidence on cost is mixed. Social media is often run by one existing employee, not a marketing team. | SZABIST qualitative study; MDPI-indexed survey of 363 SME owners; Journal of Innovation and Entrepreneurship survey of 386 Karachi startups (2025); Express Tribune, Sept 2026. | Design for one person doing everything: one clear next action, progressive disclosure, help inline. |
| Meta's own tools are described as "written by techies for techies": nested options, changing navigation, no support. | TrustRadius reviews of Meta Business Manager and Business Suite (2025); Trustpilot reviews of Ads Manager. | AdAura's advantage is calm and clarity. Avoid dense control panels and jargon on the default path. |
| AI ad tools for fashion compete on keeping the garment and model consistent, and sell "photo to ad in one click". | ImagineArt, AdCreative.ai and Kreado comparisons (vendor sources, 2026). | Show the product image everywhere; make generated visuals the hero of review screens. |
| Merchant admin design works when it is predictable, uses familiar signals and puts common tasks first. | Shopify Polaris and app design guidelines. | Keep standard controls and consistent patterns; the brand lives in type, colour and photography, not custom widgets. |
| 2026 SaaS practice favours progressive disclosure and fewer, quieter containers; dark-first is not the norm (23% of 133 products). | SaaSFrame dashboard study; saasui.design trends. | Light theme first, fewer cards, more whitespace and hierarchy. |
| Approval UIs should match the real process and separate review from sign-off. | UXPin on complex approvals; Mobbin approval patterns. | One decision bar per approval page, stating exactly what is being approved and what is not. |
| Leading Pakistani fashion houses mix eastern craft with modern design; social pages act as photo-shoot archives. | Dawn Aurora coverage; Daily Times on Sapphire; Khaadi and Generation coverage. | Editorial photography, rich but restrained colour, a serif display face that feels like a lookbook. |

Sources are listed in section 9. Most market sources are small-sample or vendor-written; treat them as direction, not measurement. The PRD's own usability test (observe a first-time merchant on a guided campaign and a returning editor on fast launch) remains the real check.

## 3. Design directions

| | A · Atelier (recommended) | B · Guided studio | C · Bold boutique |
| --- | --- | --- | --- |
| Feel | A fashion house's lookbook: calm, premium, editorial | Friendly assistant that walks you through | Confident, high-contrast retail |
| Canvas | Ivory `#F6F2EA`, white-warm surfaces | Off-white `#FBF8F6`, white cards | Pure white |
| Accent | Emerald `#1F5B46`, antique gold `#8A6420` for "waiting for you" | Terracotta `#B8492F` | Black with fuchsia `#B0105A` |
| Type | Instrument Serif display + Instrument Sans (already the brand font) | Plus Jakarta Sans | Space Grotesk uppercase + Inter |
| Navigation | Light sidebar, collapses to a rail | Top bar, four plain words | Black sidebar |
| Strength | Most distinctive; uses the brand font and the green of the editorial photo; photography-led | Easiest for first-timers | Dense and scannable for power users |
| Risk | Serif display needs care in Urdu screens (use Noto Nastaliq Urdu there) | Can feel childish for established brands | Loud; uppercase hurts readability; far from the current brand |

### Added directions (11 December 2026, second round)

| | D · Lawn print | E · Moodboard studio | F · Night atelier | G · Quiet minimal |
| --- | --- | --- | --- | --- |
| Feel | Pakistani textile heritage, festive but modern | A creative tool, like a design app | Evening-wear luxury | Calm, Apple- or Linear-like |
| Palette | Cream, deep indigo `#22306B`, saffron `#E8B05C`, madder red `#9E2B25` for "needs you" | Greige `#ECE9E4`, charcoal, rose clay `#A1473E` | Espresso black `#121110`, champagne gold `#D8B979` | White, near-black actions, colour only for status |
| Type | Fraunces display + DM Sans | Manrope | Cormorant Garamond + Inter | Geist |
| Signature | Indigo header with a block-print dot motif and a tilla-stripe border; campaigns as arched lookbook portraits; "The season ahead" strip | Each campaign is a collage board (hero photo, detail crop, brand swatch); a dark "For you" inbox of approvals; drop photos to start | Magazine-cover hero for the campaign waiting on you; numbered collection list; giant countdown to the next occasion | One quiet "needs your approval" row; list with "Step 3 of 6 · Approve the plan" in words and a thin progress bar |
| Best for | Making AdAura feel local and unmistakable | The P3 creative studio, where visuals are the work | Premium, bridal and formal-wear brands | Owners who want a plain, fast tool |
| Risk | Motifs can turn kitsch if overused: keep them to the header, borders and empty states | Less guidance for first-timers | Dark screens are harder for long forms and in daylight; serif text at small sizes | Least brand character; can feel generic again |

### Third round (11 December 2026): Moodboard studio expanded, three more directions

The owner liked **E · Moodboard studio**, so it now has two screens:

- **Campaign desk.** The rail now has labels and a credit meter. The top bar has a business switcher, search with ⌘K and notifications. A greeting sits above summary chips (needs you, campaigns, planned spend, days to the next occasion), and filter tabs are sorted by next action. Each campaign board shows a collage, its stage, team avatars, "Step N of 6" with a progress bar, budget, dates and placement, and a next-step button. A wide drop zone starts a campaign from photos. On the right: a "For you" inbox with thumbnails and timing, a week strip with occasion dots, a brand kit (palette, voice tags, tagline) and an activity feed.
- **Campaign board (pick your ad).** The header has a six-step stepper. The left column holds the brief as a pinned note, the product photos with tags and the approved plan's budget by phase. The middle is a dotted board with four Facebook Feed previews (page header, Sponsored, text, image, link bar, score and reason), with one selected, and three text options with language, tone and character count. On the right: a dark "Your choice" panel with the exact visual and text being approved, and the team's notes.

| | H · Tailor's sketchbook | I · Fashion magazine | J · Pastel lawn |
| --- | --- | --- | --- |
| Feel | A tailor's workroom: pattern paper and chalk | A fashion magazine's cover and contents page | Soft summer lawn prints, friendly |
| Palette | Pattern-grid paper, navy `#1F2A44`, tailor's-chalk red `#A33224`, tape yellow | White, black, one red `#C41E24` | Cream, mint, blush, butter, lilac tiles; teal `#1C6B62` action |
| Type | Work Sans + Caveat for handwritten notes | Bodoni Moda masthead + Inter | Outfit |
| Signature | Campaigns pinned like swatches; progress as a measuring tape; "Fittings ahead" | A giant masthead, the campaign needing you as the cover story, "In this issue" with numbered campaigns | Blush "plan is ready" hero, "Start something" quick actions, campaigns tinted in pastel |
| Risk | Handwriting and paper can feel gimmicky; use sparingly | Huge type wastes space on working screens | Can look young; pastel contrast must be watched |

### Chosen direction: L · Sunny studio (11 December 2026)

The owner picked **L · Sunny studio** and asked for every current screen in that style, adjusted to the app, with custom icons and elements. The canvas now has the full set under "Sunny studio — every screen of the app":

| Screen | Route | What changes |
| --- | --- | --- |
| Design system | — | Colour, type, buttons, chips, role badges, fields, messages, the step thread and a 36-icon custom set |
| Campaign desk | `/desk` | Next-step card with a photo collage, four figure tiles, campaigns in four stage columns (board/list toggle), Coming up, Team with role controls, brand at a glance |
| New campaign | `/campaigns/new` | Three short sections (what, goal, how it's shown) with picture choices; Facebook Feed shown as locked; "From your brand profile" and "What happens next" alongside |
| Campaign brief | `/campaigns/[id]` | Campaign header with the step thread and Brief / Plan / Photos & ads tabs; brief form; "Ask AdAura for a new plan" request; details and status history |
| Plan approval | `/campaigns/[id]/plan` | Dark campaign-idea card, objective, audience and placement, phase cards on a budget bar, hashtags, brand context, version history, and a charcoal decision bar pinned to the bottom |
| Brand profile | `/brand` | Four parts with progress; voice, language, visual treatment as picture choices, accent colour; "How AdAura sees you" preview; competitor references |
| Occasion calendar | `/occasions` | Month grid with occasion chips and a "best time to start" band, region selector, selected-occasion timing card, Looking ahead, Add occasion form |
| Sign in | `/sign-in`, `/sign-up` | Dark photo collage panel beside the sign-in form |
| Brand setup | `/onboarding` | Centred four-step thread, one question group per step, why-we-ask note |
| Small screens | `/select-business`, pending access, `/status` | Business chooser with roles, finishing-access progress, connection checks |

**Sunny studio tokens.** Linen `#F4F1EC` page, white cards, charcoal `#1D1B1F` for the sidebar, text and main buttons, slate `#5C5862` secondary text. One pastel per stage: lilac `#EEE7FB` / `#4E3C86` (brief & plan), blush `#FBE1E4` / `#7A3E48` (needs approval), butter `#FFF1C7` / `#6B4E0A` (photos & ads), mint `#DFF2EA` / `#17594F` (live). Sun `#FFE7A3` marks the current step and the focus halo; brick `#B4232F` is only for errors. Plus Jakarta Sans throughout; Noto Nastaliq Urdu for Urdu. Cards 24 px corners, controls 16 px, chips fully round.

**Custom elements.** The step thread (six beads joined by stitching), stage chips with icons, role badges, the decision bar, date tiles, photo-collage tiles, stitched dividers, and an empty-hanger illustration for empty states.

This supersedes the earlier recommendations below; they stay for the record.

### Fourth round (11 December 2026): blends of E · Moodboard studio and J · Pastel lawn

The owner liked the Moodboard studio desk and Pastel lawn, and asked for options that combine them.

| | K · Pastel moodboard | L · Sunny studio | M · Mint workroom |
| --- | --- | --- | --- |
| Base | E's layout, J's colours | Charcoal sidebar from E, pastel content from J | J's pill navigation, E's collage idea as a photo wall |
| Palette | Cream `#FFFBF6`; mint, blush, butter, lilac tints; teal `#1C6B62` action | Warm grey `#F4F1EC`, charcoal `#1D1B1F`, pastel columns, butter credits card | Mint `#EAF5EF`, deep teal `#145247`, pastel notes |
| Type | Outfit | Plus Jakarta Sans | DM Sans |
| Signature | Collage boards tinted per campaign, teal "For you" inbox, lilac brand kit; a matching "pick your ad" board | One big "next step" card, then campaigns in four columns by step (Brief & plan, Needs approval, Photos & ads, Live) | A teal "Two things need you" panel beside a masonry wall of campaign photos with pinned pastel notes |
| Risk | Busiest of the three | Columns get long with many campaigns | The wall is harder to scan by status |

**Recommendation after the fourth round:** K · Pastel moodboard. It keeps everything the owner liked about E's desk and campaign board, and Pastel lawn's colours make it friendlier without losing information. L's columns by step could become an optional board view.

**Recommendation after the third round:** E · Moodboard studio is the strongest base for a creative product: it puts photos and the decisions about them at the centre, and its campaign board already fits the P3 creative screens. Keep A · Atelier's ivory warmth and serif headings as an option for the brand layer, and D's local touches (arched portraits, tilla stripe) for occasions and empty states.

**Recommendation after the second round: A · Atelier as the base, with D's local character and B's guidance.** Keep Atelier's ivory and emerald structure, serif headings and photo-led cards. Bring in D's arched lookbook portraits, the tilla-stripe border on page headers and the season strip for occasions, and B's "your next step" hero and plain step names. Use E's collage boards and "For you" inbox when the P3 creative studio is built. F and G stay as alternatives if the owner wants a darker premium look or a plainer tool.

**First-round recommendation: A · Atelier, borrowing B's guidance patterns.** Atelier gives AdAura a look no competitor has and fits the audience's own visual culture. From B it takes the "your next step" hero, plain-language step names, and the vertical journey with one-line help. C is dropped.

## 4. The Atelier design system

### Tokens (replace the `:root` block in `client/src/app/globals.css`)

| Token | Value | Use |
| --- | --- | --- |
| `--background` | `#F6F2EA` ivory | Page |
| `--card` | `#FFFDF9` | Cards, inputs, table rows |
| `--sidebar` | `#F0EADF` | Navigation (light, not dark) |
| `--foreground` | `#1E1B16` ink | Text, the dark decision bar |
| `--muted-foreground` | `#6B645A` | Secondary text (5.3:1 on ivory) |
| `--border` | `#E4DCCD` | Dividers, card edges |
| `--primary` | `#1F5B46` emerald | The one main action, links, progress |
| `--primary-soft` | `#E3EDE7` | Positive highlights, brand nudges |
| `--attention` | `#8A6420` gold text on `#F6E7C8` | "Waiting for you", plan to approve |
| `--danger` | `#A3341F` on `#F8E1DA` | Errors, rejected, failed |
| `--ring` | `#1F5B46` | 2 px solid focus outline, 2 px offset |
| Radius | 14 px cards, 999 px buttons and pills, 10 px inputs | |

The violet palette, panel tokens and the dark sidebar are removed.

### Type

- **Display:** Instrument Serif (Google Fonts, OFL), regular weight only. Page titles 48–56 px, section titles 24–30 px, large numbers (budget, dates).
- **Body and UI:** Instrument Sans, already bundled. 15 px body, 14 px labels, 13 px meta. Weights 400, 500, 600.
- **Urdu:** add Noto Nastaliq Urdu for Urdu ad copy previews (P3), with a larger line height.

### Components (customise in `client/src/components/ui/`)

| Component | Change |
| --- | --- |
| Button | Pill shape, 44 px min height. Variants: `default` emerald, `outline` ink border, `ghost`, `inverse` (ivory on ink) for the decision bar. |
| Badge / StatusBadge | Soft pills, no dot. Four tones: attention (gold), positive (emerald), neutral (sand), danger. Plain words: "Plan to approve", "Draft", "Plan approved", "Live". |
| Card | Warm surface, 1 px border, no shadow; fewer of them. Sections without a card where possible. |
| Sidebar | Light ivory, emerald icon on the active item; "Coming next" as plain muted text, no badges; business and credits at the bottom. |
| Inputs / NativeSelect / Textarea | 44 px, 10 px radius, warm surface; label above, help below. |
| Tabs | Segmented pill filter, as in the desk mockup. |
| New: `CampaignCard` | Product photo (4:3.4), stage pill, name, product, a 6-segment progress bar, next-step link. |
| New: `NextStepHero` | Ink panel with photo, gold eyebrow "Waiting for you", serif headline, primary and "Later" actions. |
| New: `DecisionBar` | Sticky ink bar at the bottom of approval pages: what approving does, what it does not, and the two actions. |
| New: `JourneySteps` | Horizontal 6-segment bar (desktop) or vertical list with one-line help (onboarding, first campaign). |
| Removed | KPI stat cards, the dark inspector panel, the dark DecisionPanel glow, the "What you can do here" card. |

## 5. Screen by screen

| Screen | Atelier version |
| --- | --- |
| Campaign desk | Serif "Your campaigns" + New campaign. `NextStepHero` for the most urgent campaign. Campaign cards grid with filter pills (All, Needs you, Drafts). Side column: "Coming up" occasions with large dates, "Finish your brand" nudge while setup is incomplete. Team management moves to its own **Team** page. |
| Campaign brief | Photo-led header, `JourneySteps`, the brief form in one column with section headings instead of nested cards; the proposed plan summary below, not in a sticky sidebar. |
| Plan approval | Quote-style campaign idea beside the product photo, three big numbers (budget, days, placement), "How it unfolds" phase cards with budget share, `DecisionBar`. |
| New campaign | One calm column, fast-launch values marked "from your brand" in small gold text, "What happens next" as the vertical journey. |
| Occasion calendar | Month grid in ivory with serif day numbers; occasions as small emerald or gold chips; the timing plan as a side sheet with large dates instead of a dark panel. |
| Brand profile and onboarding | Lookbook layout: a brand "cover" (name in serif, accent colour, voice) at the top; the form in sections below. Onboarding keeps its step list, light instead of dark. |
| Sign-in / sign-up | Keep the photo split; ivory form side; serif headline; emerald button in Clerk's appearance. |
| Status, not found, loading | Ivory, serif headline, one action; skeletons in sand. |

## 6. Build plan

Each phase ends with `pnpm lint`, `pnpm typecheck`, `pnpm build`, the Playwright suite and a screenshot review (`tests/visual/capture.mjs`, desktop and 390 px). Visible text and accessible names that tests query stay the same unless a step says otherwise; where copy changes (for example "Campaign desk" → "Your campaigns"), the test changes in the same commit.

1. **Foundation (tokens, fonts, base components).** Replace the theme in `globals.css`; add Instrument Serif with `next/font/google` as `--font-display`; restyle Button, Badge, Card, Input, NativeSelect, Textarea, Tabs; update `StatusBadge` tones and words; update Clerk appearance colours. *Done when* every existing screen renders in the new palette without layout changes.
2. **Shell.** Light sidebar with rail collapse, business and credits footer, **Team** route (move `TeamPanel` out of the desk), breadcrumb simplified to back links on detail pages. *Done when* navigation, mobile sheet and keyboard tests pass.
3. **Desk.** `NextStepHero`, `CampaignCard` grid with filter pills, "Coming up", "Finish your brand"; remove KPI row and inspector. Needs a product image per campaign from the API (the first checked creative input, else a placeholder of the brand colour with initials). *Done when* the desk tests are updated and pass.
4. **Campaign brief, new campaign and plan approval.** `JourneySteps`, single-column forms, plan page with `DecisionBar`.
5. **Occasions and brand.** Calendar restyle, timing side sheet, brand cover, light onboarding.
6. **Auth and system pages.** Sign-in, sign-up, select business, status, not found, loading.
7. **Docs and handoff.** Rewrite `design.md` for Atelier, add D48 to ALIGNMENT (amends D47's look), README, PROGRESS with evidence.

Phase 3 depends on a campaign thumbnail; if the API does not expose one yet, the card uses the brand-colour placeholder and a follow-up is recorded.

## 7. Non-goals

- No change to flows, server actions, API calls, approvals or permissions.
- No dark mode in this pass.
- The design prototype under `Adaura-Design-Prototype/` is not updated; it stays historical evidence.
- No new component library: shadcn stays, restyled.

## 8. Open questions for the owner

1. Direction: decided — L · Sunny studio (owner, 11 December 2026).
2. Is renaming "Campaign desk" to "Your campaigns" acceptable (it changes visible text and some tests)?
3. Should Team get its own page now, or stay on the desk until P5?

## 9. Sources

- Ashiq, R. (2025). *The Potential of Social Commerce for Small Fashion Businesses in Pakistan.* [White Rose eprint](https://eprints.whiterose.ac.uk/id/eprint/233623)
- [SZABIST journal: social media marketing barriers for SMEs in Pakistan](https://journals.szabist-isb.edu.pk/index.php/sijms/article/view/23)
- [Journal of Innovation and Entrepreneurship, Feb 2025 (Karachi startups survey)](https://doaj.org/article/9d764ae13cdd4a8289bcd970d42a1c65)
- [MDPI: digital marketing adoption factors among SMEs](https://www2.mdpi.com/2305-6290/7/3/41)
- [Express Tribune: Social media now SMEs' storefront (Sept 2026)](https://tribune.com.pk/story/2628848/social-media-now-smes-storefront)
- [JEBDE 2023: Facebook marketing and online fashion retail in South Asia](https://doi.org/10.1108/JEBDE-03-2023-0005)
- [TrustRadius: "Meta is written by techies for techies"](https://www.trustradius.com/reviews/meta-business-manager-2025-03-11-16-42-44) · [Steep learning curve review](https://www.trustradius.com/reviews/meta-business-manager-2025-05-20-15-03-14) · [Trustpilot: Ads Manager](https://ca.trustpilot.com/review/adsmanager.facebook.com)
- [ImagineArt: best AI fashion ad generator](https://www.imagine.art/insights/best-ai-fashion-ad-generator) · [AdCreative.ai fashion photoshoots](https://adcreative.ai/fashion-photoshoots) · [Kreado AI: ad creative generators tested](https://kreadoai.com/article/best-ai-ad-creative-generators-ecommerce)
- [Shopify app design guidelines](https://shopify.dev/docs/apps/design-guidelines) · [Polaris](https://polaris.shopify.com/design)
- [SaaSFrame: dashboards from 133 products](https://www.saasframe.io/md/blog/saas-dashboard-statistics) · [saasui.design trends 2026](https://saasui.design/blog/7-saas-ui-design-trends-2026)
- [UXPin: designing complex approvals](https://www.uxpin.com/studio/blog/complex-approvals-app-design) · [Mobbin approval workflow screens](https://mobbin.com/explore/web/screens/approval-workflow)
- [Daily Times: Sapphire and modern retail](https://dailytimes.com.pk/1301533/a-decade-of-design-how-sapphire-shaped-modern-retail-in-pakistans-fashion-industry/) · [Dawn Aurora on fashion brands' social assets](https://aurora.dawn.com/news/1143539)
