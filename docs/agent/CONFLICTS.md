# Frontend and backend conflicts

## Photos, ads and review (/campaigns/{id}/products to /review)

The screens follow the API. Each point is something the prototype shows and the API does not do, or does differently. Each needs an owner decision before any backend work.

- **Platform.** The prototype offers and previews Instagram. The product publishes to Facebook Feed only, so only that preview is shown.
- **Scores.** The prototype shows 92 of 100. The API gives 1 to 10, and that is what is shown.
- **Ad text.** The prototype has a destination link, an intent, a competitor name and an emphasis question. The copy contract has none of them; a request takes tones, a scene and the number of pictures. Language and tone of an existing text cannot be edited by hand.
- **Text without pictures.** The prototype drafts text on its own. The API makes texts and pictures in one set. A single text can be rewritten alone, and that never touches a picture.
- **Background.** The prototype has presets and an upload. The API takes a written scene only.
- **Text on pictures.** The prototype places any text freely. The API has a discount, an offer and a call to action, each in a fixed place. One of them cannot be removed alone; restoring an earlier version removes it.
- **Picture style.** The API gives each picture its style. A member cannot choose it per picture.
- **Photos.** JPG and PNG only (the prototype also names WebP). The API stores no file names or thumbnails.
- **Models and fittings.** Removing a model is final. An approved fitting cannot be withdrawn, only replaced by approving another.
- **Team review.** The prototype has comments and "Send for approval". The API has only the decision of an Owner or Editor, with a written reason when changes are asked for.
- **Publish.** The Publish preview still opens from a link before the ad is approved. Close it when its API is connected.

## Brand profile (/brand)

The approved reference is AdAura-Prototype-Reference. Keep its three tabs and controls. The API remains authoritative for business membership, permissions, billing, revisions, campaign readiness and saved values.

### 1. Product only picture style

- The prototype offers Lifestyle, Studio and Product only. GET and PUT /v1/brand currently support lifestyle, studio and promotional.
- The editor omits visual_treatment when Product only is selected. After a successful save it stores that choice in this browser for the current Clerk user and organization. Other devices, other members and generation still see the previous server style. Without a saved style, setup can remain incomplete and block planning.
- Add product_only to validation, persistence, snapshots, completeness checks, generated types and downstream creative prompts. Agree how to handle legacy promotional profiles before migration. Never silently convert promotional to product_only.
- Verify a new business can finish setup with Product only, another authorized member reads it, a stale update fails, and the selected campaign version generates a product shot without a model.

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

- The prototype shows sample PKR prices, a Pro tier, payment method and invoices. Use the actual catalog, usage, rates and Paddle sandbox state for purchases. Scale is an inquiry preview only. Agree the third plan, currency, limits and prices before provisioning it. A local business currency selection must never change checkout amounts.
- Payments currently opens the Paddle portal for eligible owners. To render payment history inline, supply authorized masked method details and paginated receipts. Never expose full payment credentials. Verify cancellation dates, failed renewals and entitlement changes after a verified webhook.
