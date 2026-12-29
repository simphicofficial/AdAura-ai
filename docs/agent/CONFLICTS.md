# Frontend and backend conflicts

## Campaign screens (/campaigns to /campaigns/{id}/publish)

The owner's rule: AdAura-Prototype-Reference decides the design. The frontend builds every part of it, also where the API has no support yet. Those parts work in the browser only. They are kept in local storage for one member, business and campaign, so other members and devices do not see them, and clearing the browser removes them.

The last column is what the backend team needs to add or decide. Items marked **Owner** need a product decision first, because they go against the PRD or cost credits.

### Campaign list

| The prototype has | What the frontend does today | Needed from the backend |
| --- | --- | --- |
| Delete a campaign | Real: it is deleted for the whole team, after a message that says what happens to the plan limit. | Resolved (D66, FR-141). |
| Budget, dates and a picture on each card | **Closed (D65).** The list answer has them. The first 12 campaigns show their own picture, and a campaign without one shows an example photo. | Nothing. |
| Pause, resume and end | Changes the plan kept in this browser. Nothing is sent to Meta. | Delivery commands with permission checks, and the state read back from Meta. |
| Upcoming posts | Counts the posts planned in this browser. | Scheduled posts, see Publish. |

### Brief and plan

| The prototype has | What the frontend does today | Needed from the backend |
| --- | --- | --- |
| Target audience, duration in days, start date and budget | **Closed (D63).** Saved with the campaign and sent to the planner as fields. A plan lasts 1 to 90 days, where the prototype allows 365. | Nothing. |
| An occasion in free words | Sent to the planner inside `notes` and kept in this browser. An occasion from the business calendar is sent by its id. | A free-text occasion stored on the campaign. |
| Drafting again after changing only the dates, budget or audience | While the plan waits for approval, it is turned down with the new values as notes, which drafts a new version for 1 credit. | A redraft request with typed fields. |
| The same change after the plan is approved | The API refuses it (`not_plannable`). The member is told what to change instead. | A way to draft a new plan for an approved campaign. |
| Lifestyle as a third photo style | Not selectable. The brief offers On a model and Product only, as the prototype's brief does. | See Brand profile, point 1. |
| Location and language on the plan | Read from the brand profile today, not from the version the plan was made with. | Both in the plan answer. |

### Photos & ads: Image

| The prototype has | What the frontend does today | Needed from the backend |
| --- | --- | --- |
| WebP photos | Converted to PNG or JPG in the browser before upload. | Accept WebP, or confirm that the conversion stays. |
| Background presets, a described background and an uploaded one | The preview shows them. Only words are sent, as `scene` (200 characters). The uploaded picture itself is never sent. | Preset ids, a background asset and a generated background. |
| Free text on the picture in a chosen place | **Closed (D70).** Drawn into the stored picture with "Continue to review", and part of the approval. "Clear" takes it off. | Nothing. |
| One picture for each generation | The API makes 3 to 5 pictures and 3 texts in one set. All are shown. | **Owner:** confirm the number of pictures and the price of a single one. |
| Switching between model and product only inside the studio | The photo style belongs to the brief, and changing it withdraws the approved plan. The studio leads to the brief. | **Owner:** decide whether the style may change without a new plan. |

### Photos & ads: Content

| The prototype has | What the frontend does today | Needed from the backend |
| --- | --- | --- |
| Drafts from an intent, a product difference, a competitor and their message | **Closed (D68).** AdAura's text model writes the chosen draft again from these answers, as a new version, for 1 credit. The prototype changes all three drafts at once and shows no price. A competitor's website is sent as a name; no website is read here. | Nothing. |
| Caption up to 1,500 and description up to 500 characters | The API allows 125 and 30, a headline of 40 and 5 hashtags. Longer text can be typed but must be shortened before review. | **Owner:** confirm the limits for each placement. |
| Any call to action | Only the buttons the API offers for the campaign's goal are accepted. | **Owner:** confirm the list for each goal. |
| Destination link | **Closed (D64).** Checked and stored with the ad, and part of its approval. | The publishing package must refuse an ad without a link (P4). |
| Instagram | Previewed only. | **Owner:** the PRD publishes to Facebook Feed only. Decide whether Instagram is in scope. |

### Review

| The prototype has | What the frontend does today | Needed from the backend |
| --- | --- | --- |
| Save for later | A mark in this browser. | A saved state on the campaign, if the team should see it. |
| Approving everything on the ad | The approval covers the picture and text versions. It covers the website link too (D64) and the text on the picture (D70). | Nothing. |
| Scores out of 100 | **Decided.** Reviews keep 1 to 10. Only the launch checklist on Publish counts to 100. | Nothing. |

### Publish

| The prototype has | What the frontend does today | Needed from the backend |
| --- | --- | --- |
| Budget, dates, posts each week, a split between platforms and a posting calendar | All worked out and kept in this browser. | A schedule for one approved ad version, with its total checked on the server. |
| Page and Instagram account | Shows the business name as an example. | The connected accounts and their state, see Ad accounts. |
| Final approval, publish now and scheduling | Changes the plan kept in this browser. The screen says that nothing is sent to Meta. | The publish approval, the Meta publish worker and its receipts. |
| Campaign score | Counted in the browser from a fixed checklist. It is not a forecast. | Nothing, unless the score should be stored or use market data. |

### Differences where the API does more

These have no place in the prototype and were kept: trying a failed picture again, version history, quality findings on each ad, "Keep it as it is", plan versions and the explanation of every step (under More actions). An approved fitting can only be replaced by approving another, and removing a model is final.

## Brand profile (/brand)

The approved reference is AdAura-Prototype-Reference. Keep its three tabs and controls. The API remains authoritative for business membership, permissions, billing, revisions, campaign readiness and saved values.

### 1. Product only picture style

- **Decided, 28 December 2026.** The brand has the three styles of FR-044: Lifestyle, Studio and Promotional. Product only is a choice of each campaign (FR-042), so setup and the brand editor do not offer it.

### Questions the setup has and the prototype does not

- **Monthly ad budget** (step 2). FR-017 says it is collected during onboarding. It uses the prototype's own field style.
- **What makes your products special?** (step 1). It is the profile's product description, which the API needs before the setup is complete and the first campaign can start, and which the plan and the ads are written from. [The onboarding plan](ONBOARDING-BACKEND-UPGRADE.md) wanted both on the Brand page only; a new customer would then finish the setup and still be sent to another page. **Owner:** say so if this question should move to the Brand page.

### 2. Competitor names

- Planning accepts a brand name or a website. GET and PUT /v1/brand/references support website URLs and reading jobs. A name alone stays in the scoped browser store, uses one of the visible slots and supplies no server research or planning context.
- Support typed references with stable IDs, a display name and an optional validated URL. Enforce the combined limit, permissions and revision checks server-side. Queue website reading only for entries with a URL.
- Verify a mixed list round-trips across team members. Removing a name must preserve website jobs, and a Viewer must be unable to add or delete references.

### 3. Prefill and preview

- See [three-step onboarding](ONBOARDING-BACKEND-UPGRADE.md). Saved values take priority. Browser onboarding defaults are suggestions for missing fields. Agree a mapping from multiple product categories to the primary fashion category.
- The preview uses sample photography, captions and a brand initial. The brand response does not supply a preview logo. Define the approved business-logo source if the prototype avatar should follow uploaded branding. Agree mappings for legacy free-text voices outside the three presets. Keep existing values when no replacement was chosen.
- Verify switching organizations isolates defaults and assets. Once the API supports the missing values, migrate local choices with user confirmation and remove the browser overrides.

## Workspace settings

### Business (/organization)

- Clerk owns the organization name and logo. The business API currently saves region and time zone with an expected revision. Logo changes still apply immediately through Clerk. The prototype stages the logo until Save and mirrors the name to Brand. Decide whether the business and brand names should be synchronized before changing that behavior.
- Business email, phone, website, currency, first weekday and countries outside PK/IN/BD are browser preferences scoped to the user and organization. They cannot affect billing, campaign currency, scheduling or other members. Extend GET and PUT /v1/business with validated fields, supported regions and explicit locale semantics. Reject stale or unauthorized writes and preserve existing campaign snapshots.
- Approvals, Performance and Accounts and billing email switches are local previews. No mail is sent. Define business versus per-member ownership and delivery defaults. Support opt-out, permission checks, retries and deduplication before switching on delivery.
- Ownership transfer previews a member selection only. A real transfer needs a server operation that validates both active memberships, prevents loss of the last owner, reconciles Clerk roles and records an audit event. Owner exit remains guarded. Verify revoked membership during transfer, duplicate submits and two concurrent owners.

### Team (/organization?tab=team)

- Memberships and invitations provide identity, role and state. The directory uses initials, Now for the current member, Not joined for invitations and Unavailable for missing activity. Provide authorized avatar and last_active_at fields, define how activity is recorded and restrict it to the selected business. Verify that another tenant cannot see either field.

### Ad accounts (/accounts)

- The prototype shows paired Facebook Page and Instagram profile cards, slot usage, defaults and reconnect actions. The frontend now shows those cards using sample data. Editing page or profile labels and changing connection state only updates component state. Reload restores the examples. Connect account explains the unavailable Meta login or links to Billing at the slot limit. The preview role switch is a visual fixture and cannot authorize real changes. No live connection, sync times or provider permissions are established by it. Confirm which profile metadata is in scope under the single Meta integration and Facebook Feed publishing requirement. Do not infer Instagram publishing from the design.
- Before any real use, provide business-scoped connection, expiry, access checks and profile data, enforce plan limits and owner authorization, and test disconnect and reconnect with sandbox accounts.

### Billing (/billing)

- The prototype shows sample PKR prices, a Pro tier, payment method and invoices. Use the actual catalog, usage, rates and Paddle sandbox state for purchases. Scale is a custom plan by inquiry on both the landing page and Billing (D73). Agree the third plan, currency, limits and prices before provisioning it. A local business currency selection must never change checkout amounts.
- Payments currently opens the Paddle portal for eligible owners. To render payment history inline, supply authorized masked method details and paginated receipts. Never expose full payment credentials. Verify cancellation dates, failed renewals and entitlement changes after a verified webhook.

## Sign-in and landing page

- The prototype asks for email and password on one form with **Remember me**. Clerk's hosted form asks for the email first and decides the next step itself, and shows "Secured by Clerk" (and "Development mode" on test keys). The frontend styles that form as the prototype. One combined form needs a custom Clerk flow and password sign-in enabled; removing the badge needs a paid Clerk plan.
- The landing page canvas shows Instagram in the prototype and Facebook in the app, because AdAura publishes to Facebook Feed only. Decide whether the landing page should show Instagram.
- The prototype lists three plans, including Pro. The checkout catalog has two. Add Pro to the catalog or drop it from the prototype.
