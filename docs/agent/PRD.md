# AdAura product requirements

AdAura helps small and medium fashion businesses in South Asia ([D60](ALIGNMENT.md)) take a product photograph from campaign idea to a reviewed, scheduled single-image ad on Facebook Feed. A merchant can then see what happened, understand a decline and approve a specific change. The release succeeds when an authorized team can complete that journey in one desktop or laptop workspace, recover from interruptions and explain every charge, approval and external change.

The normative requirement identifiers come from [FRS v2.4](../AdAura_FRS_v2_4.docx). The owner’s Facebook Feed placement decision and conditional fitting decision apply across all 141 requirements. See [source alignment](ALIGNMENT.md), [individual acceptance cases](REQUIREMENTS-TRACEABILITY.md) and the [screen contract](UI-CONTRACT.md).

## People, business boundary and permissions

A **business** is one Clerk Organization, with its own brand, members, Meta ad accounts, subscription, credit balance, campaigns and history. A person can switch between businesses. Each role operates only inside the selected business. The architecture defines the role names. The following grants are the initial product policy.

| Capability | Owner | Editor | Viewer |
| --- | --- | --- | --- |
| View workspace, existing campaigns, campaign content, reports, jobs and notifications | Yes | Yes | Yes |
| Edit brand, calendar and drafts, create campaigns, request quoted generation, accept reviewed versions | Yes | Yes | Read |
| Approve plan (G1) and content (G2) | Yes | Yes | Read |
| Authorize publish (G3), replace a live ad (G4), approve budget changes (G5) or change delivery settings | Yes | Prepare proposals | Read |
| Manage connected accounts, roles, invitations and billing, including checkout, top-ups and portal | Yes | View connection availability | View connection availability |

The first organization creator becomes Owner. Protect the last active Owner against removal or demotion until ownership is transferred. Enforce these rules in FastAPI for every entry point, including approval resumes. Persist local user profiles and membership references. Clerk handles password verification, recovery and organization membership. Renewal failure restricts normal operations to viewing existing campaigns and associated history. Keep session controls and the Owner's billing recovery path accessible. Existing Meta delivery continues under the previously approved settings.

## The merchant journey and acceptance criteria

| Capability | Expected experience and release acceptance | FRS v2.3 |
| --- | --- | --- |
| Accounts and access | Register with Google or a one-time code sent by email (D71), sign in, switch business, sign out. Invite teammates and enforce their roles. Owner connects through Meta OAuth, discovers accounts, selects one, sees external ID/name/currency/timezone/status, reconnects or disconnects. Expired rights or a missing eligible Facebook Page block submission with a recovery action. | FR-001–015 |
| Brand memory | Preview the [three-step frontend](ONBOARDING-BACKEND-UPGRADE.md) with browser-only drafts. Server onboarding integration is pending. Collect brand name, fashion category, product context, audience, preferred language, visual style and approximate monthly budget. Optionally use up to three public competitor sites. Failed retrieval displays a status and planning proceeds. The campaign-start form may open during onboarding. Persist the first campaign draft and consume its slot only once FR-017 is complete. Every created campaign retains its original brand snapshot. | FR-016–023 |
| Planning | Guided mode explains the next input. Fast launch prefills from the brand and relevant history. Merchant confirms objective, product, audience, presentation mode, the Facebook Feed placement, timeline, posting cadence and budget, then edits, regenerates or approves the exact brief. Show proposed plan separately from delivery authorization. | FR-024–032 |
| Occasion calendar | Curated South Asian occasions support regional filters, estimated lunar dates, manual overrides and custom occasions. Show days remaining, suggested start, cadence and tone. Provide a relevant 14-day notification and occasion hashtags. | FR-033–039 |
| Visual studio | Accept one or more product references. **On a model** accepts an uploaded or generated model, then requires a selected fit using both model and product. **Product only** requires a selected product image and takes it directly to Studio. Keep garment details visible for comparison. Produce 3–5 genuinely generated choices per initial request, support studio, lifestyle and promotional scenes, format renditions and brand-styled overlays. Regenerate a single variant on request. | FR-040–050, D2 |
| Copy studio | Generate captions, descriptions, brand/product hashtags, supported headlines and CTAs in the brand language. Apply selected intent, voice, limits and optional competitor context. Provide at least two variants, manual edits, regeneration, selection and restoration with complete history. | FR-051–065 |
| Review and packaging | Review every visual and copy item against the approved brief, brand and the Facebook Feed placement. Display a quality score of 1–10, concise reason, policy flags and **exactly one** prioritized improvement. Accepting the suggestion produces a new version for review, declining preserves the item. G2 records the approved selection. Validate file type, byte size, dimensions, ratios and text constraints per feed. | FR-066–077 |
| Publish and schedule | Show the Facebook Feed preview, account and Page, audience, budget, currency and dates in the connected ad account's timezone. Owner confirms these exact values at G3. Create resources paused, store individual external mappings, show status/rejection reason and resume only missing reconciled steps. Meta review precedes activation or scheduled start. | FR-078–091, D1 |
| Campaign desk | List all campaigns for the business. The selected campaign exposes settings, selected content, complete history and external mappings. Present only state-eligible edits. An Owner or Editor can delete a campaign that is not live, after a confirmation that says what it does to the plan limit (FR-141, D66). Surface pending approvals, upcoming posts/events, brand setup, job progress, performance and recommendations. | FR-092–095, 119–127 |
| Reporting | Retrieve periodic campaign and creative measurements with time range, source, retrieval time and available placement breakdown. Show impressions, clicks, reach, engagement and spend when supplied. Derive CTR, CPC and CPM when inputs and denominators permit. Keep genuine zero distinct from unavailable. Offer date-range filtering. | FR-096–107 |
| Improvement | Deliver a weekly in-app summary covering strengths, weaknesses and available actions. Show decline evidence, prior and current windows and a concrete corrective action. Allow one-click generation of a replacement followed by the full review and G4. Compare eligible active campaigns/accounts using comparable measured performance. Show the exact changes, and require G5 before applying. | FR-108–118 |
| Billing | Display tiers, next renewal, monthly and non-expiring top-up balances, campaign slots, connected accounts and capacity-based upgrades. Redirect to Paddle sandbox checkout or customer portal. Verified payment activates the plan or grants a top-up exactly once. Consume monthly credits first. Deny the specific over-limit action. On failed renewal, identify the recovery path. | FR-128–140 |

## Financial estimates

Performance displays **Estimated ROAS scenario** for a user-selected campaign and time range. Require the unit price in account currency, estimated gross margin (0–100%), estimated units attributable to that campaign (integer ≥ 0), and Meta-reported spend for the same range. Show which values came from the merchant and when spend was retrieved. Mixed currency, missing data or a zero denominator yields an unavailable ratio. Never infer sales from clicks.

- Estimated revenue = price × estimated units.
- Estimated ROAS (×) = estimated revenue ÷ ad spend.
- Estimated contribution after ads = estimated revenue × gross margin fraction − ad spend. Label this as an estimate before other business expenses.

For example, $40 per garment × 5 estimated units gives $200 scenario revenue. At $80 spend, estimated ROAS is **2.5×**. A 50% gross margin leaves **$20 estimated contribution after ads**. With no unit count, show the missing assumption. Zero units entered with positive spend gives 0×. Scenario values stay separate from measured Insights and from budget-change evidence. [Definition and rationale](ALIGNMENT.md)

## Approval, versioning and delivery states

| Gate | What is authorized | What requires a new decision |
| --- | --- | --- |
| G1 | Plan version, objective/product, mode, targeting outline, Facebook Feed placement, schedule and budget | A material brief edit creates a new plan version and invalidates dependent authorization. |
| G2 | Selected visual/copy versions and their Facebook Feed checks against that plan | Product, model, selected fitting, content, language, placement or review change affecting the package. Restoring an old version creates a new selection. |
| G3 | Exact publish package including selected Page, account, Facebook Feed placement, final targeting, spend and schedule | Edit to any bound value, loss of permission, read-only state or changed approval. A duplicate click reuses the original operation. |
| G4 | Reviewed replacement version, preview, existing target ad and deployment instruction | Different target, content or account, stale target revision, or withdrawn eligibility. Keep prior ad serving until the replacement is approved and ready. |
| G5 | Time-limited proposal naming all budgets, old values, new values and rationale | Changed budget, expired proposal, limit, eligibility or account state. Recompute for a new decision. |

The user-visible campaign states are **Draft, Review, Submitting, Submitted, Platform Review, Scheduled, Active, Paused, Rejected, Failed and Completed**. Fitting, copying, waiting for a human, provider timeout and retrying are stage or job details. Keep them visible alongside the campaign state. The [workflow contract](AGENT-WORKFLOW.md) and [data and API contract](DATA-AND-API.md) define how to recover and transition.

## Release boundaries and evaluation

The product covers single-image paid feed ads for fashion businesses, one Meta integration and Paddle sandbox billing. Native mobile, Instagram and other Meta placements, organic posting, video/Reels/Stories, carousel, a second ad network, storefront or pixel setup, live payments, parallel ad experiments and a standalone occasion-fit score are outside this release. Third-party review and account eligibility determine whether a real ad can run. A provider test, simulated replay and observed delivery each need their own evidence label.

For acceptance, run the merchant journey in two independent businesses. Exercise both creative modes on Facebook Feed. Demonstrate durable pause/resume at G1–G5, failed publishing recovery with stable remote IDs, accurate credit balances under retries, recovery from failed renewal, and a sparse-data report plus a measured decline. Record dated evidence against each FR in the [progress tracker](PROGRESS.md). For usability evaluation, observe a first-time merchant complete a guided campaign and a returning editor use fast launch. Record where each needed help and time each journey. No numerical adoption or completion target was supplied.
