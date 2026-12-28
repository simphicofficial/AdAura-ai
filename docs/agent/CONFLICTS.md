# Frontend and backend conflicts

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
