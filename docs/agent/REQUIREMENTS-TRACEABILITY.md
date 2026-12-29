# AdAura requirements traceability

Use this register to find the test that demonstrates a requirement. Each delivery row uses the November 2026 FRS v2.3 number. Its section identifies the receiving feature and the corresponding scope module. All 140 rows are **planned** at baseline. A fixture or a prototype interaction can demonstrate a design, while an implementation pass requires evidence against the application. Record the run, result, environment and remaining provider dependency in [progress](PROGRESS.md).

The source of the numbered obligations is the [functional requirements specification v2.4](../AdAura_FRS_v2_4.docx). It is [v2.3](../AdAura_FRS_v2_3_Final%28withRevision%29.docx) plus FR-141, a team-approved addition (D66). The [revised scope](../AdAura_fyp_scope_document-final_with_revision_history.docx) supplies objectives BO-1 to BO-8, features FE-1 onward within each module, limitations LI-1 to LI-10 and the academic work breakdown. Qualify an FE with its module, since the numbers restart. The folder contains a scope and an FRS. It contains no separately titled SRS. The [prototype design history](../../Adaura-Design-Prototype/docs/requirements-and-design.md) cites an older 135-requirement draft and an apparent missing FR-104. Use the v2.4 identifiers below for code, tickets and acceptance.

**Owner decision D1, revised 4 December 2026.** FRS §2 specifies Meta (Facebook) only. The release baseline is a single-image paid ad on **Facebook Feed** through one Meta integration. A 30 November amendment adding Instagram Feed was withdrawn. The acceptance tests below cover Facebook Feed only. [Alignment decisions](ALIGNMENT.md)

## Objectives and the release demonstration

| Scope objective | Demonstration |
| --- | --- |
| BO-1 Unified campaign operation for fashion SMEs | A business owner completes onboarding, creates a campaign, approves it and sees its status and results in one desktop browser session. |
| BO-2 Structured plan | Given a garment, brand and objective, review the Facebook Feed recommendation, dates, posting schedule and budget. Change one element and approve the saved revision. |
| BO-3 Product visuals | Upload a garment, inspect model presentation, scenes, brand styling, text overlay and renditions for the Facebook Feed placement. |
| BO-4 Copy | Request language- and tone-appropriate copy for a placement, compare variants, edit and restore a version. |
| BO-5 Quality review | Show each item’s score, reason and single suggestion, accept one revision and require a person to approve the result. |
| BO-6 Direct connection and delivery | With an eligible Meta ad account, preview, confirm, submit or schedule to Facebook Feed, then reconcile resource identifiers and status. Keep integration testimony distinct from fixture evidence. |
| BO-7 Performance improvement | Review dated measurements, inspect a decline and its evidence, generate a replacement and approve it before submission. |
| BO-8 Metered subscriptions | In Paddle sandbox, activate a plan, use monthly credits, purchase persistent top-ups, enforce campaign/account caps and recover from failed renewal. |

## Functional delivery and acceptance

The expected results below are also a checklist for UAT. The test may span multiple services. UI-only evidence cannot establish server-side authorization, accounting, external acceptance or safe retry behavior.

### 4.1 Authentication and account setup

Scope M1 FE-1–3 and FE-5. Clerk establishes identity and active organization. The AdAura API authorizes operations and resolves the local business record.

| FRS ID | Behavior | Acceptance evidence to collect |
| --- | --- | --- |
| FR-001 | Email registration | Register a new user with Google or a one-time code sent by email; no page asks for a password (D71). Reject invalid input and keep credentials with Clerk. |
| FR-002 | Protected access | Open a protected screen and call its API with and without valid credentials. Only a valid authorized session receives business data. |
| FR-003 | Session lifetime | Log out and simulate expiry. A subsequent protected request cannot continue under the terminated session. |
| FR-004 | Business membership | Give two users membership in one organization and one user membership in a second organization. Verify shared business data and correct isolation after switching. |
| FR-005 | Role authorization | Exercise one permitted and one denied action per role through the API. Attempt to reuse a resource ID from another organization. |
| FR-006 | Connection dashboard | List the selected organization's connected ad accounts and show a status for each, including a reconnect-required account. |

### 4.2 Meta account connections

Scope M1 FE-4–5. Exercise the OAuth callback, account discovery, selection and connection eligibility separately from a Clerk login.

| FRS ID | Behavior | Acceptance evidence to collect |
| --- | --- | --- |
| FR-007 | Authorize Meta | An authorized member begins and completes the Meta authorization flow for the ad account. A callback with mismatched authorization state fails without creating a connection. |
| FR-008 | Discover accounts | Following consent, display the accounts the provider returns, including a useful empty result if none are accessible. |
| FR-009 | Select an account | Select one of two discovered accounts. Only the chosen account is associated with the active business. |
| FR-010 | Check permissions | Remove a required grant or the required Facebook Page permission and attempt its dependent operation. The operation fails before a provider mutation. |
| FR-011 | Connection metadata | After selection, read back platform, external ID, name, currency, timezone and status from the business connection. |
| FR-012 | Detect expired grants | Simulate expired or revoked authorization. The account is marked as requiring reconnection and the user is informed. |
| FR-013 | Reconnect | Reconnect the same external ID under an authorized session. The existing connection and its history remain addressable. |
| FR-014 | Disconnect | An authorized member disconnects an account and future operations against that connection stop. Deny the same request from a disallowed role. |
| FR-015 | Block ineligible publication | Attempt to submit with missing authorization and with an ineligible account state. Assert zero external create operations. |

### 4.3 Business and brand profile

Scope M2 FE-1–4. Onboarding and Brand Profile edit the same organization-owned data. Campaign creation records a snapshot.

| FRS ID | Behavior | Acceptance evidence to collect |
| --- | --- | --- |
| FR-016 | Guided onboarding | Check the [three-step placeholder](ONBOARDING-BACKEND-UPGRADE.md) and local resume. Verify server persistence separately after integration. |
| FR-017 | Brand attributes | Save and reload brand name, fashion category, target audience, preferred language, visual preferences and approximate monthly ad budget in US dollars (D72). |
| FR-018 | Shared brand context | Trace the saved brand revision into planner, generator, reviewer and reporting inputs. |
| FR-019 | Edit a profile | Change each onboarding attribute from the profile using a permitted member. Reload and verify all saved values. |
| FR-020 | Future campaign inheritance | Create A, edit the brand, then create B. A keeps its original configuration and content. B uses the edited profile. |
| FR-021 | Competitor references | Save zero and three website URLs. A fourth is rejected by the API even if the form is bypassed. |
| FR-022 | Public competitor retrieval | For an accessible public fixture, retrieve contextual information and make its source available to generation. |
| FR-023 | Optional retrieval | Return a timeout or unavailable source. The user can still create the campaign and generation proceeds without that context. |

### 4.4 Campaign planning

Scope BO-2, §7 and M9 FE-3–4. The planner owns initial media, timing and spend recommendations. The approved plan version supplies downstream inputs.

| FRS ID | Behavior | Acceptance evidence to collect |
| --- | --- | --- |
| FR-024 | Initiate a campaign | Select the promoted product and an objective. Resume the resulting draft under the same business. |
| FR-025 | Generate a brief | Supply brand, product, audience and goal. Validate the structured brief and show how it reflects the supplied fields. |
| FR-026 | Platform recommendation | The planner recommends only the supported Facebook Feed single-image placement. Verify that no other placement can be selected. |
| FR-027 | Timeline and schedule | Verify both a campaign timeline and proposed posting dates or cadence in the generated brief. |
| FR-028 | Proposed allocation | Verify that the brief includes a budget allocation for the planned Meta campaign and its approved placements. |
| FR-029 | Editable before approval | Change the generated campaign fields including schedule and allocation, save them and approve that precise revision. |
| FR-030 | Persistent plan and state | Reload at two stages and verify the saved plan, its revision and current workflow state. |
| FR-031 | Guided mode | As a first-time user, complete a campaign with each stage and its required inputs explained. |
| FR-032 | Fast launch | Prefill fields from the business profile and eligible campaign history. Let the user confirm or change them. Exercise the no-history case. |

### 4.5 Occasion calendar

Scope M3 FE-1–4. Use expected lunar dates with local overrides and organization-specific custom entries.

| FRS ID | Behavior | Acceptance evidence to collect |
| --- | --- | --- |
| FR-033 | South Asian occasion catalog | Load the maintained list of fashion-relevant South Asian occasions for a selected period. |
| FR-034 | Expected lunar date | Under the D6 working default, 1 Shawwal 1447 AH converts to 20 March 2026 and back using the `islamic-civil` calendar in UTC. Show this as a planning estimate. Apply a regional override in one business and verify its adjusted display retains the original estimate and leaves another business’s date intact. |
| FR-035 | Regional and custom entries | Filter by region, override a suggested date and create a custom occasion. Reopen and confirm the edits are scoped correctly. |
| FR-036 | Days remaining | Fix the business calendar date and compare the displayed countdown with the selected event date, including the day of the event. |
| FR-037 | Timing advice | Move the campaign closer to an occasion and verify suggested start date, frequency and communication tone are present and appropriate. |
| FR-038 | Fourteen-day alert | With a fixed calendar clock, verify a relevant upcoming occasion 14 days out is included and one 15 days out is excluded. |
| FR-039 | Occasion hashtags | Associate an occasion and generate copy. Verify the returned hashtags reflect the occasion in addition to general product terms. |

### 4.6 AI visual generation

Scope BO-3 and M4 FE-1–5. Use fashion product images, the campaign and brand snapshot. The prototype models selection and fitting as two explicit interactions.

| FRS ID | Behavior | Acceptance evidence to collect |
| --- | --- | --- |
| FR-040 | Garment inputs | Upload one image and then several fashion product images. Verify their campaign association and availability to generation. |
| FR-041 | Contextual visuals | Run a visual request and trace its selected garment image and campaign context through to a generated promotional image. |
| FR-042 | Fashion model presentation | For a model-led creative, require a selected model and current garment fitting before generating. Inspect the result against the garment. Product-only creatives can skip both stages. |
| FR-043 | Scene replacement | Replace a neutral product background with the scene specified by the campaign and inspect garment fidelity. |
| FR-044 | Three treatments | Request studio, lifestyle and promotional treatments and inspect a representative output for each. |
| FR-045 | Brand styling | Set recognizable brand preferences and verify the generation input and output across multiple variants. |
| FR-046 | Feed renditions | Export renditions for Facebook Feed. Measure actual width, height and aspect ratio against the enabled format profile. |
| FR-047 | Three to five variants | A new generation request returns 3–5 selectable visual variants inclusive. Exercise both configured boundaries. |
| FR-048 | Select a visual | Select one result, reload, and confirm review uses that exact version. |
| FR-049 | Regenerate one visual | Regenerate a single unsuitable variant. Other variants remain available and the replacement has a distinct version. |
| FR-050 | Branded text overlays | Exercise discount, limited-offer and CTA overlays, and the member's own words at each place (D70). Confirm that nothing is added unasked. Inspect text, brand font and colors on the generated output. |

### 4.7 Copy and captions

Scope BO-4 and M5 FE-1–7. General hashtags and headlines are explicit v2.3 additions. Intent selection survived the removal of concurrent experiments.

| FRS ID | Behavior | Acceptance evidence to collect |
| --- | --- | --- |
| FR-051 | Captions | Generate and display captions for the Facebook Feed placement. |
| FR-052 | Product descriptions | Generate a description referencing the promoted fashion product. |
| FR-053 | General hashtags | Without an occasion, generate hashtags relevant to the product, brand and objective. |
| FR-054 | Headlines | For placements supporting a headline, generate headline copy and map it only to the supported field. |
| FR-055 | Calls to action | Generate CTA text aligned with the campaign objective and expose it for selection or editing. |
| FR-056 | Preferred language | For each supported brand language, generate the full set of text outputs and review the language and script. |
| FR-057 | Selected intent | Select two contrasting emotional tones before generation and inspect whether the output reflects each choice. |
| FR-058 | Copy variant count | Verify each new generation request returns at least two distinct selectable copy variants. |
| FR-059 | Brand voice | Compare variants against the saved brand voice and tone with the same brief. |
| FR-060 | Optional competitor context | Inspect generation with usable competitor context and again with none. Both complete and the first can reflect contextual differentiation. |
| FR-061 | Format constraints | Generate overlength copy for an enabled placement. The prepared fields satisfy its configured character and formatting rules. |
| FR-062 | Manual edits | Edit a generated item before approval and verify the changed text is the selected revision submitted to review. |
| FR-063 | Regenerate copy | Regenerate a chosen item and verify that the new version is separately addressable. |
| FR-064 | Select copy | Choose a preferred variant, revisit the campaign and verify downstream use of that version. |
| FR-065 | History and restore | Generate, edit, then restore an earlier version. The restored text becomes current and all generated and edited versions remain in history. |

### 4.8 Meta creative preparation

Scope M7 FE-1. Packaging and deterministic validation run before submission using the selected placement profile.

| FRS ID | Behavior | Acceptance evidence to collect |
| --- | --- | --- |
| FR-066 | Transform approved assets | Prepare an approved visual/copy selection and inspect the resulting file type, byte size, dimensions and API-ready payload. |
| FR-067 | Validate format | For each dimension, ratio, type, size and primary-text limit, test an accepted value and an out-of-bounds value. Show a specific error before submission. |
| FR-068 | Unsupported formats | Attempt an unsupported format through UI and API paths. It cannot reach the publishing adapter. |

### 4.9 Content review and approval

Scope M6 FE-1–4. The reviewer evaluates the current item versions before an approval is allowed.

| FRS ID | Behavior | Acceptance evidence to collect |
| --- | --- | --- |
| FR-069 | Review all items | Generate visual and copy items, then open approval. Each approvable item carries review evidence against the active plan and brand. |
| FR-070 | Brand checks | Feed a mismatch in language, tone and visual styling. Review reports the affected brand dimensions. |
| FR-071 | Channel and format checks | Provide an item ill-suited to its intended placement. Review records the suitability and compatibility result. |
| FR-072 | Advisory policy check | Use a policy-flagged fixture. Display the concern and distinguish internal advice from Meta's own review decision. |
| FR-073 | Quality scale | Inspect each item’s score and enforce the inclusive range 1–10. |
| FR-074 | Score explanation | Alongside each score, display a concise explanation linked to the reviewed item version. |
| FR-075 | Exactly one recommendation | Each review response contains one prioritized recommendation, including responses generated for multiple items. |
| FR-076 | Accept or reject advice | Accept to generate a revised version for review. Reject and verify that the current content stays intact. |
| FR-077 | Explicit content approval | Attempt publishing with one unapproved or superseded selected item and observe refusal. Approve all selected reviewed items before submitting. |

### 4.10 Publishing and scheduling

Scope M7 FE-1–4. Distinguish final user confirmation, an accepted API submission and the provider’s delivery state.

| FRS ID | Behavior | Acceptance evidence to collect |
| --- | --- | --- |
| FR-078 | Create confirmed single-image resources | With an eligible connection and approved single-image creative, confirm on the final review screen. Verify resources are created only after confirmation. |
| FR-079 | Campaign budget | Submit daily and lifetime budget cases. Compare provider amounts, currency and type to the approved allocation. |
| FR-080 | Audience and geography | Read submitted targeting and verify audience and geography match the approved brief. |
| FR-081 | Placements | Submit to Facebook Feed. Compare the provider's effective placement with the approved Facebook Feed placement and verify that no other placement is enabled. |
| FR-082 | Submit prepared resources | Capture the controlled provider submission for the approved assets and settings and reconcile its result. |
| FR-083 | External IDs | After each successful resource creation, read its provider ID back against the correct organization, campaign and attempt. |
| FR-084 | Submission outcome | Exercise success and provider rejection. Show confirmation or failure and useful sanitized provider error information. |
| FR-085 | Partial failure | Stop a sequence after a successful provider create and before the last step. Persist completed IDs and the specific failed or unknown step. |
| FR-086 | Safe recovery | Retry a known partial success and simulate a lost response. Resume after confirmed steps and reconcile uncertain results before creating again. |
| FR-087 | Date range | Set start and end dates, reload and reject a campaign end before its start. |
| FR-088 | Ad account timezone | Choose an account timezone different from the browser timezone. Verify the exact provider timestamps for the user's local schedule. |
| FR-089 | Future start | Submit a supported scheduled-start case and confirm the provider start time and subsequent scheduled display. |
| FR-090 | Campaign lifecycle display | Exercise and display Draft, Review, Submitting, Submitted, Platform Review, Scheduled, Active, Paused, Rejected, Failed and Completed. Reconcile delivery states with provider observations. |
| FR-091 | Placement preview | Before confirmation, inspect the Facebook Feed preview with its eligible Page, image and copy. Change the image or copy and verify a refreshed preview. |

### 4.11 Campaign management

Scope M9 FE-1, FE-2 and FE-6. Preserve the per-campaign record as it moves across stages.

| FRS ID | Behavior | Acceptance evidence to collect |
| --- | --- | --- |
| FR-092 | Business campaign list | Populate two organizations and confirm each list returns all and only that organization's campaigns. |
| FR-093 | Campaign details | Inspect a campaign’s complete configuration, generated content, current status and provider resource mappings. |
| FR-094 | Content history | Review generated content history after replacement, resubmission and campaign completion. |
| FR-095 | Eligible modifications | For each supported setting change, verify role and lifecycle eligibility server-side. An ineligible change produces a clear refusal. |
| FR-141 | Campaign deletion | Delete an unused draft and create another at once. Delete a campaign that used credits and verify that it still counts until the renewal and that no credit returns. Verify refusals for a live campaign, running work, a stale revision, a Viewer and another business, and that the records stay. |

### 4.12 Performance tracking

Scope M8 FE-1. Test stored measurements separately from the rate calculations and UI display.

| FRS ID | Behavior | Acceptance evidence to collect |
| --- | --- | --- |
| FR-096 | Periodic retrieval | Trigger the periodic job with active campaigns on an eligible account. Store available provider results and record retrieval status. |
| FR-097 | Measurement provenance | For each measurement, inspect platform, resource ID, reporting date range and retrieval timestamp. |
| FR-098 | Impressions | Supply campaign- and creative-level impressions and inspect the displayed values for both resources. |
| FR-099 | Clicks | Supply campaign- and creative-level clicks and inspect the displayed values for both resources. |
| FR-100 | Reach | Supply campaign- and creative-level reach and inspect the displayed values for both resources. |
| FR-101 | Engagement | Supply available engagement metrics for campaign and creative. Verify metric labels and values against the response. |
| FR-102 | Spend | Provide campaign spend and currency. Inspect the stored and displayed values. |
| FR-103 | CTR | For 10,000 impressions and 200 clicks, show 2%. Verify a zero denominator or missing input yields unavailable. |
| FR-104 | CPC | For spend 1,000 and 200 clicks, show 5 in account currency per click. Verify undefined cases. |
| FR-105 | CPM | For spend 1,000 and 10,000 impressions, show 100 in account currency per thousand. Verify undefined cases. |
| FR-106 | Missing versus zero | Retain an explicitly reported zero. For a missing metric, show unavailable, including in dependent calculations. |
| FR-107 | Date filter | Select a date interval and compare results to the provider buckets for the same period and ad account timezone. |

### 4.13 Analysis and improvement

Scope M8 FE-2–6. Use only eligible, recent and comparable evidence for recommendations. Label any modeled return explicitly.

| FRS ID | Behavior | Acceptance evidence to collect |
| --- | --- | --- |
| FR-108 | Weekly digest | Over a completed week, produce an in-app notification with strengths, weaknesses and available recommended actions. |
| FR-109 | Comparative performance | Supply comparable creatives with different outcomes and surface strong and weak performers using the stated metric. |
| FR-110 | Meaningful decline | Under D7, exactly a 20% relative CTR drop with sufficient volume qualifies. Exercise a larger drop, a near miss and an insufficient-volume case, including the two windows and cooldown. |
| FR-111 | Evidence display | Open a flagged item and inspect underlying periods, counts, metric values and change so the conclusion is reproducible. |
| FR-112 | Practical correction | Every identified underperformer carries at least one actionable correction tied to its measured problem. |
| FR-113 | One-click replacement | Initiate one replacement visual or copy from the flagged item. Reuse its campaign context and retain the original. |
| FR-114 | Replacement reapproval | Attempt to submit a new version before review and explicit approval. The same quality and approval gates apply to the replacement. |
| FR-115 | Estimated return | Enter estimated units sold over the selected period, unit price and margin in the campaign's currency context. With 10 estimated units, price 2,000, margin 30% and observed spend 5,000, estimated ROAS is 4× and estimated contribution after ad spend is 1,000. Show unavailable ROAS for missing inputs or zero spend. |
| FR-116 | Financial labeling | Inspect summary cards and detail views. Label the return ratio **Estimated ROAS scenario** with its multiplier, period and inputs. Label scenario revenue and contribution after ad spend as estimates in account currency. Show which inputs the merchant supplied and when the platform reported spend. |
| FR-117 | Comparable redistribution | With comparable active campaigns or connected Meta ad accounts, propose a budget change using cost per the same outcome. Suppress a proposal when comparison data is insufficient. |
| FR-118 | Approval for optimization | Before approval, confirm proposed budget or optimization changes make no provider mutations. After approval, apply the exact authorized change once. |

### 4.14 Workflow coordination and jobs

Scope M9 FE-1, FE-2, FE-5 and FE-6. Durable workflow, queue jobs and provider statuses are separate records.

| FRS ID | Behavior | Acceptance evidence to collect |
| --- | --- | --- |
| FR-119 | Persistent campaign lifecycle | Trace one campaign from plan through generation, review, approval, submit or schedule, monitoring and improvement in its state records. |
| FR-120 | Resume after interruption | Interrupt and restart a worker between stages. Resume from persisted state with prior decisions and outputs intact. |
| FR-121 | Pass approved outputs | Inspect downstream inputs after each approval. The approved revisions flow forward without the user re-entering their data. |
| FR-122 | Human gates | At every defined approval gate, simulate waiting, rejection, approval and replay. Only explicit authorized approval advances the approved action. |
| FR-123 | Nonblocking tasks | Launch generation, synchronization and periodic retrieval. The API returns a job or accepted response and the UI remains usable while each runs. |
| FR-124 | Visible active jobs | Inspect running jobs from the UI. Each shows its current status and a meaningful operation description. |
| FR-125 | Recoverable retries | Simulate a transient fault and verify bounded configured retries. Exercise exhaustion and a permanent fault and inspect terminal status. |
| FR-126 | Job outcome notices | Finish one task successfully and fail another. Verify both outcomes produce a user-visible notification for the right business. |
| FR-127 | Home dashboard | Seed active campaigns, highlights, upcoming posts, brand status, pending approvals, occasions and improvement recommendations. Confirm each appears and empty states are truthful. |

### 4.15 Subscription and billing

Scope BO-8, §7 and M10 FE-1–7. The organization owns the entitlement. Use Paddle sandbox and exercise the server-side limit checks.

| FRS ID | Behavior | Acceptance evidence to collect |
| --- | --- | --- |
| FR-128 | Plan catalog | Open billing and inspect the available plans and their configured entitlements. |
| FR-129 | Hosted checkout | Choose a plan and verify redirection to the corresponding Paddle sandbox hosted checkout. |
| FR-130 | Activation and monthly grant | A verified successful payment activates the selected tier and grants monthly credits. Re-deliver the event and verify one grant. |
| FR-131 | Monthly consumption | Complete a billable operation and reconcile the monthly ledger against the active allocation. |
| FR-132 | Campaign slots | Exercise campaign creation and the configured release condition. Compare slot counts to the tier cap. |
| FR-133 | Connected account slots | Link an eligible Meta ad account with a Facebook Page and verify it counts once. Reconcile the organization’s connected account count to its tier cap. |
| FR-134 | One-time top-ups | Buy a separate top-up in sandbox. Consume monthly credits first and carry the unspent top-up through cycle renewal without expiry. |
| FR-135 | Server-enforced quotas | Exhaust generation balance, campaign slots and account capacity separately. Their corresponding mutations are refused, including simultaneous last-slot or last-credit requests. |
| FR-136 | Usage screen | Compare plan, monthly usage/allocation, top-up balance, campaign and account usage/limits, renewal date and billing status with persisted records. |
| FR-137 | Webhook synchronization | Replay authenticated subscription and payment events including repeats and late delivery. Verify the effective subscription and ledger reconcile with sandbox state. |
| FR-138 | Failed renewal | After confirmed failure, members can view existing campaigns. Test mutation refusal and billing recovery after the issue resolves. |
| FR-139 | Self-service portal | Open an authorized Paddle sandbox portal session and check the supported paths for payment details, invoice history, and cancellation. Switch tiers inside AdAura (D52, 25 December 2026): an upgrade charges and grants the share of the month left, a downgrade starts at the renewal and can be undone, and a declined card changes nothing. |
| FR-140 | Capacity upgrade guidance | Exhaust a tier before cycle end and show the next available tier with a capacity-based justification. Handle the highest tier without inventing a larger plan. |

## Scope features and revision decisions

Numbers in the middle column are current **v2.3** FR numbers. A business objective can supply a requirement even when the scope module's feature list omits it.

| Scope module | FE to FRS mapping | Interpretation |
| --- | --- | --- |
| M1 Authentication and ad accounts | FE-1 → 001. FE-2 → 002–003. FE-3 → 004–005. FE-4 → 007–015. FE-5 → 006, 012–014. | Identity and provider connection are independent. |
| M2 Brand | FE-1 → 016–017. FE-2 → 018. FE-3 → 021–023, 060. FE-4 → 019–020. | A partial or failed public fetch leaves planning available. |
| M3 Planner | FE-1 → 033–035. FE-2 → 036–037. FE-3 → 037–038. FE-4 → 039. | Core brief fields 024–030 derive from BO-2 and scope §7. The previous occasion-fit FE-5 was removed. |
| M4 Visuals | FE-1 → 040–042. FE-2 → 046. FE-3 → 045, 050. FE-4 → 047–049. FE-5 → 043–044. | BO-3 includes on-model product presentation. |
| M5 Copy | FE-1 → 039, 051–056, 058. Current FE-2 → 057. FE-3 → 062–064. FE-4 → 059. FE-5 → 061. FE-6 → 060. FE-7 → 065. | The previous FE-2 for concurrent experiments was removed. User choice among variants remains. FR-054 is a team-approved addition. |
| M6 Review | FE-1 → 069–071. FE-2 → 073–074. FE-3 → 075–076. FE-4 → 072. FE-5 → 027. FE-6 → 028–029. FE-7 → 025–029. | FR-077 requires human approval. FE-5–7 are satisfied by the approved plan under the FRS revision decision. Content review does not generate a second schedule, allocation or media plan. |
| M7 Publishing | FE-1 → 066–068. FE-2 → 078–086, 090. FE-3 → 087–089. FE-4 → 091. | Direct submission of a supported single-image ad requires confirmation for Facebook Feed. |
| M8 Performance | FE-1 → 096–107. FE-2 → 109–112. FE-3 → 108. FE-4 → 115–116. FE-5 → 117–118. FE-6 → 113–114. | Reviews apply to replacements. Budget comparisons can occur between eligible campaigns on the single supported platform. |
| M9 Coordination and UI | FE-1 → 092–095, 119–123. FE-2 → 092–093, 127. FE-3 → 031. FE-4 → 032. FE-5 → 123–126. FE-6 → 092–095, 127, 141. | FR-141 is a team-approved addition. Fast launch prefills from brand/history and still requires human approval. |
| M10 Billing | FE-1 → 128–130, 137. FE-2 → 131–133, 136. FE-3 → 134. FE-4 → 135. FE-5 → 140. FE-6 → 138. FE-7 → 139. | Billing is functional in Paddle test mode. Limits and credits apply to the organization. |

### Retired IDs and stale references

| Former ID and version | Removed behavior | Treatment in the current FRS |
| --- | --- | --- |
| v1 FR-040 | Standalone occasion-fit score | Occasion selection still influences planning and copy. Current FR-040 is image upload. |
| v2.0 FR-076 | A second posting schedule generated at content review | The planner supplies the schedule in current FR-027. Current FR-076 is the recommendation decision. |
| v2.0 FR-077 | A second budget allocation at content review | Current FR-028–029 own allocation and editing. Current FR-077 is explicit content approval. |
| v2.0 FR-078 | A separate review-stage media plan | The approved brief contains the plan. Current FR-078 concerns creating Meta resources. |
| v2.1 FR-098 | Campaign duplication | Current FR-032 supports prefill. Current FR-098 is the impressions display. |

Historical ID numbers in the FRS §3 prose were reused during the v2.3 renumbering even though parts of the removal log say otherwise. The active §4 definitions and revision-history v2.3 row resolve that inconsistency. V2.2 temporarily retired headline copy. V2.3 explicitly restores it as FR-054 and adds general hashtags as FR-053.

## Constraints and quality evidence

| Scope ID | Implementation and verification consequence |
| --- | --- |
| LI-1 Fashion only | Use fashion garments and a fashion-business brief for end-to-end acceptance. |
| LI-2 Selected networks | FRS §2 names Meta (Facebook) only. D1 limits publication to Facebook Feed. Verify every other destination and unsupported format is excluded from publication. |
| LI-3 Visual fidelity | Include fine embroidery, transparent material and layered garments in visual UAT. The reviewer must be able to inspect and regenerate an unsuitable variant. |
| LI-4 Language model limitations | Examine copy for product facts, language and voice. Keep editing and explicit approval available. |
| LI-5 Advisory scoring | Expose a reason and one improvement. A good score cannot authorize publication. |
| LI-6 Third-party approval | Distinguish fixture, test-account submission and observed live capability in acceptance evidence. Provider authorization and external review control delivery. |
| LI-7 Reporting lag | Display measurement period, retrieval time and unavailability. Recently launched campaigns may have no data. |
| LI-8 Online operation | Exercise disconnected and timed-out external services and show an honest recoverable or failed state. |
| LI-9 Sandbox billing | Demonstrate complete Paddle sandbox purchase, renewal, failed renewal, recovery, portal and top-up flows. |
| LI-10 Limited evidence | Use only comparable connected-account measurements for recommendations. Show an insufficient-evidence state otherwise. |

Test measurable behaviors directly: at most three competitor URLs, 14-day occasion notices, 3–5 visual variants, at least two copy variants, scores from 1 to 10, exactly one prioritized content recommendation and a weekly in-app digest. Test tenant isolation, replay safety, interrupted workflows, human authorization, asynchronous responsiveness and the difference between missing and zero metrics using the rows above. The supplied FRS gives no numerical SLA for availability, latency, concurrency, retrieval cadence, RPO or RTO. Treat any values chosen by engineering as implementation targets and record measured results separately.

FR-034, FR-110, FR-115, FR-117 and FR-128–140 rely on product or configuration choices. Apply the resolved scope and estimate basis in the [alignment decisions](ALIGNMENT.md), the [product requirements](PRD.md) and the [technical plan](TECHNICAL-PLAN.md). For reproducible evidence, include the configured lunar method, analysis window, decline threshold, comparison basis or billing catalog revision as relevant, together with timezone and fixture period.

## Academic scope and work breakdown

The proposal names Air University as sponsor, the supervisor and FYP committee as reviewers, and fashion SMEs as intended users. Its 38-row work breakdown includes system and integration tests (task 26), issue capture and correction (27–28), platform configuration (31), third-party integration verification (32), user acceptance and demo preparation (33), final report (36) and supervisor evaluation (37). Attach actual outcomes and outstanding external approvals to the release evidence. The academic materials contain no scoring rubric or fixed numerical pass mark.

The textual WBS groups analysis/planning (25 days), design (35), development (150), testing (35), deployment (25), and completion/documentation (20). The Gantt spans March 2026 through April 2027. Its zero-percent rows and internal date differences make it a historical plan.

The six older scope wireframes cover onboarding, campaign planning, ad creation, media planning, publishing and analytics. Multi-network media plans, organic post examples and platform comparison panels in those illustrations must be interpreted against FRS §2 and the final prototype. Scope tables and figures provide historical evidence. Use the progress record for actual delivery.
