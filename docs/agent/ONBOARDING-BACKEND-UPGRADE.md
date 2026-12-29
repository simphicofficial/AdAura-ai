# AdAura three-step onboarding backend upgrade

**Status** Connected to the brand profile on 28 December 2026. The three steps save through `PUT /v1/brand`, with no new endpoint. The field contract and sequence below are what a later upgrade can still add. Applies to FR-016 through FR-023.

The approved UI is [the three-step setup](../../client/src/app/onboarding/setup-form.tsx). Its visual source is AdAura-Prototype-Reference/pages/onboarding.html, onboarding.css and onboarding.js. Preserve the three steps and the existing Clerk sign-in and business selection.

## Current behaviour

- Continue, Back, Save and finish later and Finish save the answers to the brand profile with its revision, so an unfinished setup opens where it was left on any device. A Viewer is sent to the desk.
- Step 1 also asks for a product description and step 2 for a monthly budget, because every campaign needs them (FR-017). The mapping between the answers and the API's fields is in `client/src/features/brand/setup.ts`.
- Picture styles are Lifestyle, Studio and Promotional, as FR-044 names them. Product only is a choice of each campaign, not of the brand.
- Your role, team size, your name and main goal have no place in the API. They stay in this browser, where the overview uses them, and guide no plan or picture.

## Field contract to add

Use stable API enum keys with display labels mapped in the client. Keep the following choices and limits.

| Step | UI field | Backend work |
| --- | --- | --- |
| 1 | Your role | Member preference per business. Business owner, Marketer, Designer, Agency partner or Other. Never assign a Clerk role from this answer. |
| 1 | What do you sell? | Store a deduplicated list of Clothing, Footwear, Bags, Jewelry, Watches and Other accessories. Require at least one to advance. Preserve the existing free-text fashion category separately. |
| 1 | Team size | Store Just me, 2–5, 6–20, 21–50 or 51+ as a business size range. Do not change seat limits. |
| 1 | Your name | Optional member display name, up to 60 characters. Do not overwrite the Clerk account name. |
| 2 | Brand name | Map to brand_name, up to 80 characters. Do not rename the Clerk organization. |
| 2 | Main goal | Drive sales, Get more visits or Build awareness. Map to the supported campaign objective when prefilling a new brief. |
| 2 | Audience and market | Map to target_audience (350) and primary_market (100). Retain Unicode and existing data when omitted. |
| 3 | Ad language | Map English, Roman Urdu and Urdu to the existing copy_language values. Preserve right-to-left Urdu preview. |
| 3 | Brand voice | Warm, Confident, Minimal or My own words. Map presets to approved brand voices and store a distinct optional sample caption of at most 240 characters. Ignore hidden custom text when a preset is selected. |
| 3 | Picture style | Lifestyle, Studio or Product only. Add explicit product-only support across schemas and creative defaults. Never map Product only to Promotional. Preserve existing promotional preferences. |

## Implementation sequence

1. **Separate setup completion from campaign readiness.** The existing brand editor needs product description and monthly budget. Keep those in Brand settings alongside accent colour and optional competitor references. Do not fabricate missing values. Define an onboarding completion flag and keep FR-017 prerequisites enforced server-side before campaign creation. Show a direct Brand settings link for missing prerequisites.
2. **Persist drafts and ownership.** Add a versioned business setup draft with a member-specific portion, current step 1–3, status, revision and timestamps. Enforce tenant filtering and membership at read and write time. Allow Owners and Editors to save shared defaults. Deny Viewer writes. Never expose another member's personal answers.
3. **Define typed API operations.** Proposed GET and PUT /v1/onboarding. Return the schema version, revision, authorized answers, current step and status. Accept partial saves with expected_revision and intent (save, defer, skip or finish). Keep skip distinct from defer. Validate allowed values, lengths and transitions. Return field errors for invalid input and a conflict for stale revisions. Make retries idempotent.
4. **Finish atomically.** Save onboarding and merge authorized nonempty shared defaults into the correct brand revision in one transaction. Keep existing campaign snapshots immutable. Preserve budget, descriptions, references and styles that the wizard never edits. Never trigger publishing, paid jobs or approval changes from onboarding.
5. **Migrate existing records.** Preserve completed brands. Map partial legacy drafts by missing answers, never by reusing the old four-step index alone. Keep raw legacy data for rollback. Do not silently upload browser drafts. Offer an explicit import for the signed-in user and active organization, validating every value.
6. **Connect the frontend.** Regenerate the typed client, replace the local storage adapter with server actions and show verified save, failure, retry and resume states. Update desk prompts, campaign readiness links and deep links. Clear cached data on organization or membership changes. Remove the temporary browser draft only after a successful save.

## Acceptance checks

- [ ] Compare all steps, selection states and the transition at desktop and mobile widths with the approved prototype. No fourth step.
- [ ] Validate multi-select, Back, keyboard navigation, custom text, all three languages, reduced motion, skip, defer and resume after signing in on another device.
- [ ] Test two businesses, distinct roles, revoked membership, concurrent edits, repeated finish, interrupted requests and an outdated revision.
- [ ] Verify the old brand editor remains usable and missing budget or product details lead to Brand settings. No fabricated profile completion, campaign, approval, credit debit or Meta action.
- [ ] Check migration and rollback against existing complete and partial records. Verify generated API types, client tests and API tests before enabling persistence.
