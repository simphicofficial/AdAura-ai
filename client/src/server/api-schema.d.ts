// Generated from openapi.json by pnpm api:generate.
export interface paths {
    "/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Health */
        get: operations["health"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/ready": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Readiness */
        get: operations["readiness"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/assets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List Assets
         * @description The business's images, newest first. Without ``kind`` the list holds uploads only
         *     (product images and model photos); generated images are listed with ``kind=generated``.
         */
        get: operations["list_assets"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/assets/upload-intents": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Create Upload Intent
         * @description Start an upload. The answer holds the link to send the file to; it lasts ten minutes.
         */
        post: operations["create_upload_intent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/assets/{asset_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Asset */
        get: operations["get_asset"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/assets/{asset_id}/complete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Complete Upload
         * @description Say the file was sent. The image is then checked in the background (see the job).
         */
        post: operations["complete_upload"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/assets/{asset_id}/view": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * View Asset
         * @description A link to the checked image that works for five minutes. The original is never served,
         *     and an image whose files were deleted has no link.
         */
        get: operations["view_asset"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/billing/checkout": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Start Billing Checkout
         * @description A Paddle transaction for a plan, to open in Paddle's checkout overlay (FR-129).
         */
        post: operations["start_billing_checkout"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/billing/plan-change": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Preview Plan Change
         * @description What switching to a plan costs and changes, before the Owner confirms (FR-139).
         */
        get: operations["preview_plan_change"];
        put?: never;
        /**
         * Change Plan
         * @description Switch the plan at Paddle (FR-139). The webhook that follows changes the business.
         */
        post: operations["change_plan"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/billing/plans": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Billing Plans */
        get: operations["list_billing_plans"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/billing/portal": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Open Billing Portal
         * @description A short-lived Paddle portal link for this business's subscription (FR-139).
         */
        post: operations["open_billing_portal"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/billing/quote": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get Quote
         * @description What one operation costs now, the rate version to send with the request, and whether
         *     the business's available credits cover it.
         */
        get: operations["get_quote"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/billing/rates": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List Billing Rates
         * @description What each paid action costs now, from the same rates a hold uses. A rate of 0 is free.
         */
        get: operations["list_billing_rates"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/billing/top-ups": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Start Billing Top Up
         * @description A Paddle transaction for one-time credits, which never expire (FR-134).
         */
        post: operations["start_billing_top_up"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/billing/usage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get Billing Usage
         * @description Plan, limits, credits, the subscription's renewal and status, and what to buy next
         *     when a limit is reached (FR-136, FR-140).
         */
        get: operations["get_billing_usage"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/brand": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Brand */
        get: operations["get_brand"];
        /** Save Brand */
        put: operations["save_brand"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/brand/references": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List References */
        get: operations["list_references"];
        /** Save References */
        put: operations["save_references"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/brand/references/{reference_id}/retry": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Retry Reference */
        post: operations["retry_reference"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/business": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get Business Settings
         * @description Region and timezone used for occasions and days remaining (D28).
         */
        get: operations["get_business_settings"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * Update Business Settings
         * @description Owner changes the region or timezone. Send ``expected_revision`` (0 for defaults).
         */
        patch: operations["update_business_settings"];
        trace?: never;
    };
    "/v1/campaigns": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List Campaigns
         * @description The business's campaigns, newest change first (FR-092).
         */
        get: operations["list_campaigns"];
        put?: never;
        /**
         * Create Campaign
         * @description Create a draft from the complete brand (FR-024). Send ``Idempotency-Key``.
         */
        post: operations["create_campaign"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/prefill": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get Campaign Prefill
         * @description Fast-launch suggestions from the brand and the latest campaign (FR-032).
         */
        get: operations["get_campaign_prefill"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get Campaign
         * @description Full campaign detail with its brand snapshot and status history (FR-093).
         */
        get: operations["get_campaign"];
        put?: never;
        post?: never;
        /**
         * Delete Campaign
         * @description Delete the campaign for the whole business. Used credits are not returned (D66).
         */
        delete: operations["delete_campaign"];
        options?: never;
        head?: never;
        /**
         * Update Campaign
         * @description Edit the fields the campaign's status allows (FR-095).
         */
        patch: operations["update_campaign"];
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/content-history": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get Content History
         * @description Every version the campaign ever held, across all its sets, one page at a time. Stale
         *     sets are included, and it reads the same in every campaign state (FR-065, FR-094).
         */
        get: operations["get_content_history"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/creative-input": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Creative Input */
        get: operations["get_creative_input"];
        /**
         * Save Creative Input
         * @description Replace the campaign's product images. ``expected_revision`` is 0 for the first save.
         */
        put: operations["save_creative_input"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/decisions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Record Decision
         * @description Approve or reject exactly what was reviewed: the plan version (G1, FR-030, FR-031) or
         *     the selected content (G2, FR-077). A G2 answer carries ``job_id: null``.
         */
        post: operations["record_decision"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/deletion": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get Campaign Deletion
         * @description What deleting the campaign would do now. Show it before asking for the decision.
         */
        get: operations["get_campaign_deletion"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/fittings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List Fittings
         * @description The selected model, the main product image, the fittings newest first, and what is
         *     still missing before content can be generated.
         */
        get: operations["list_fittings"];
        put?: never;
        /**
         * Request Fitting
         * @description Generate a fitting of the main product image on the selected model. Credits are held
         *     before any work starts.
         */
        post: operations["request_fitting"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/fittings/{fitting_id}/decision": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Decide Fitting
         * @description Accept or reject a generated fitting. Accepting replaces an earlier accepted one.
         */
        post: operations["decide_fitting"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/generations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List Generations
         * @description The campaign's sets, newest first, with how much of each was delivered.
         */
        get: operations["list_generations"];
        put?: never;
        /**
         * Request Generation
         * @description Generate a set of visuals and copy from the approved plan. Credits are held for every
         *     visual before any work starts; each is charged only when it is delivered.
         */
        post: operations["request_generation"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/generations/quote": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Quote Generation
         * @description What a set of this size costs now, whether the balance covers it and, if not, the
         *     largest set it does cover. Holds nothing.
         */
        get: operations["quote_generation"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/generations/{set_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get Generation
         * @description One set: every slot with its status, the reason when it failed, and the version it
         *     shows with its Facebook Feed format check.
         */
        get: operations["get_generation"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/generations/{set_id}/items/{item_id}/crop": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Crop Item
         * @description Crop a visual to 1:1 or 4:5 around a focus point. Free. Always cut from the picture the
         *     model made, with the overlays the item shows, so cropping twice never stacks.
         */
        post: operations["crop_item"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/generations/{set_id}/items/{item_id}/edit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Edit Item
         * @description Change a text by hand (FR-062). Free. A text that breaks a Facebook Feed rule answers
         *     422 with every finding and nothing is stored.
         */
        post: operations["edit_item"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/generations/{set_id}/items/{item_id}/history": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get Item History
         * @description Every version of one item, newest first: where it came from, who asked for it and its
         *     Facebook Feed format check.
         */
        get: operations["get_item_history"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/generations/{set_id}/items/{item_id}/instruct": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Instruct Item
         * @description Change a visual by a written instruction. Paid: 0 is charged when the picture comes
         *     back unchanged or as a near-copy of another one.
         */
        post: operations["instruct_item"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/generations/{set_id}/items/{item_id}/overlays": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Add Item Overlay
         * @description Draw a discount, limited-offer or call-to-action overlay on a visual. Free. The result
         *     is a new version of that visual; the earlier one stays readable.
         */
        post: operations["add_item_overlay"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/generations/{set_id}/items/{item_id}/regenerate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Regenerate Item
         * @description Make one visual or one text again; the other items are not touched (FR-049, FR-063).
         *     Paid: 0 is charged when nothing usable comes back.
         */
        post: operations["regenerate_item"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/generations/{set_id}/items/{item_id}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Restore Item
         * @description Bring back any earlier version of an item as a new version (FR-065). Free.
         */
        post: operations["restore_item"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/generations/{set_id}/retry-missing": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Retry Missing Generation
         * @description Generate only what a set is missing. Credits are held for the retried slots alone, so
         *     a recovered set costs what a first-time success would have.
         */
        post: operations["retry_missing_generation"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/model": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * Select Campaign Model
         * @description Select the campaign's model, or clear it. Fittings made with another model are
         *     superseded.
         */
        put: operations["select_campaign_model"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/plans": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List Plans
         * @description Plan versions, newest first, and the decisions taken on them (FR-029–031).
         */
        get: operations["list_plans"];
        put?: never;
        /**
         * Start Plan
         * @description Ask for a plan draft (FR-025–028). Holds one credit until the plan is stored.
         */
        post: operations["start_plan"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/plans/{version}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get Plan
         * @description One plan version with its fingerprint, which a G1 decision must quote.
         */
        get: operations["get_plan"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * Edit Plan
         * @description Edit the latest plan (FR-029). ``version`` must be the latest version.
         */
        patch: operations["edit_plan"];
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/reviews": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List Reviews
         * @description The latest review of every version the campaign shows now (FR-073 to FR-075).
         */
        get: operations["list_reviews"];
        put?: never;
        /**
         * Review Again
         * @description Ask for a new review of a shown version whose last one failed or was skipped. Free.
         *     409 while one is under way, when one is in force, or after 5 reviews of that version.
         */
        post: operations["review_again"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/reviews/{review_id}/recommendation": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Decide Recommendation
         * @description Accept or reject a review's recommendation (FR-076). Accepting starts the paid action
         *     the recommendation names, on the words the review stored, and answers 202; 0 is charged
         *     when nothing usable comes back, and the recommendation is then open again. Rejecting
         *     stores the decision and answers 200; the content is not touched.
         */
        post: operations["decide_recommendation"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/campaigns/{campaign_id}/selection": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get Selection
         * @description The selected visual and text, with what an approval would name and what still blocks
         *     one (FR-048, FR-064, FR-093).
         */
        get: operations["get_selection"];
        /**
         * Put Selection
         * @description Select a visual, a text and the page the ad opens, together or one by one. A visual or
         *     a text is the version its item shows now, from a set made from the campaign as it stands;
         *     one without a review gets it. Selecting what is already selected changes nothing and
         *     leaves an approval standing; any other change withdraws it.
         */
        put: operations["put_selection"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/email-preferences": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Email Preferences */
        get: operations["get_email_preferences"];
        /**
         * Save Email Preferences
         * @description Personal state, so allowed in read-only mode.
         */
        put: operations["save_email_preferences"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/email/unsubscribe": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Unsubscribe */
        post: operations["unsubscribe"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Events */
        get: operations["get_events"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/invitations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Invitations */
        get: operations["list_invitations"];
        put?: never;
        /**
         * Create Invitation
         * @description Owner invites someone by email (FR-004). Send ``Idempotency-Key``.
         */
        post: operations["create_invitation"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/invitations/{invitation_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Revoke Invitation
         * @description Owner withdraws a pending invitation. Allowed in read-only mode: it only reduces access.
         */
        delete: operations["revoke_invitation"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/jobs/{job_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Job */
        get: operations["get_job"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Me */
        get: operations["get_me"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/members": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Members */
        get: operations["list_members"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/members/{membership_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Remove Member
         * @description Owner removes a member (FR-005). Allowed in read-only mode: it only reduces access.
         */
        delete: operations["remove_member"];
        options?: never;
        head?: never;
        /** Change Member Role */
        patch: operations["change_member_role"];
        trace?: never;
    };
    "/v1/models": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List Models
         * @description The business's models, newest first.
         */
        get: operations["list_models"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/models/consent": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get Model Consent
         * @description The consent statement to show before a model photo is used, with its version.
         */
        get: operations["get_model_consent"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/models/generate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Generate Model
         * @description Generate a model from a description. Credits are held before any work starts.
         */
        post: operations["generate_model"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/models/upload": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Upload Model
         * @description Add a model from a checked model photo. The consent is recorded with who confirmed it.
         */
        post: operations["upload_model"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/models/{model_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Model */
        get: operations["get_model"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/models/{model_id}/archive": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Archive Model
         * @description Archive a model. Fittings made with it in campaigns still being edited are superseded,
         *     and its files are deleted 30 days later.
         */
        post: operations["archive_model"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/notifications": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Notifications */
        get: operations["list_notifications"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/notifications/{notification_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * Mark Notification Read
         * @description Personal state, so allowed in read-only mode.
         */
        patch: operations["mark_notification_read"];
        trace?: never;
    };
    "/v1/occasions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List Occasions
         * @description Occurrences in the window, earliest first (FR-033–037).
         */
        get: operations["list_occasions"];
        put?: never;
        /**
         * Create Occasion
         * @description Add a custom occasion (FR-035). Send ``Idempotency-Key``.
         */
        post: operations["create_occasion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/occasions/{occasion_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Delete Occasion
         * @description Remove a custom occasion. Catalog occasions cannot be removed.
         */
        delete: operations["delete_occasion"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/occasions/{occasion_id}/override": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * Set Occasion Override
         * @description Set this business's planning date for one occurrence (FR-034).
         */
        put: operations["set_occasion_override"];
        post?: never;
        /**
         * Clear Occasion Override
         * @description Return to the estimate for one occurrence.
         */
        delete: operations["clear_occasion_override"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/webhooks/clerk": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Receive Clerk Webhook */
        post: operations["receive_clerk_webhook"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/webhooks/paddle": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Receive Paddle Webhook
         * @description Verify the raw body, save the event and queue its processing, then answer 200 (FR-137).
         *     Nothing is parsed or trusted before the signature check; nothing is granted here.
         */
        post: operations["receive_paddle_webhook"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/webhooks/resend": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Receive Resend Webhook
         * @description Apply one signed delivery report. Reports only move an email forward, so a repeated one
         *     changes nothing and needs no inbox; the payload holds an address and is not kept.
         */
        post: operations["receive_resend_webhook"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/workspace": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Workspace */
        get: operations["get_workspace"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        /**
         * Action
         * @description What a member asks for. Stored on the operation row; the database checks the same
         *     list.
         * @enum {string}
         */
        Action: "regenerate" | "instruct" | "recommendation" | "crop" | "overlay" | "restore" | "edit";
        /** ActionOut */
        ActionOut: {
            action: components["schemas"]["Action"];
            /** Credits */
            credits: number;
            /** Dropped */
            dropped: string[];
            /**
             * Job Id
             * Format: uuid
             */
            job_id: string;
            /**
             * Operation Id
             * Format: uuid
             */
            operation_id: string;
            work: components["schemas"]["Work"];
        };
        /** ApprovalOut */
        ApprovalOut: {
            /**
             * Decided At
             * Format: date-time
             */
            decided_at: string;
            /**
             * Decided By
             * Format: uuid
             */
            decided_by: string;
            /** Decision */
            decision: string;
            /** Feedback */
            feedback: string | null;
            /** Fingerprint */
            fingerprint: string;
            /** Gate */
            gate: string;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Role At Decision */
            role_at_decision: string;
            /** Standing */
            standing: boolean;
            /** Superseded At */
            superseded_at: string | null;
            /**
             * Target Id
             * Format: uuid
             */
            target_id: string;
            /** Target Version */
            target_version: number;
        };
        /** ArchiveModelRequest */
        ArchiveModelRequest: {
            /** Expected Revision */
            expected_revision: number;
        };
        /**
         * AssetKind
         * @enum {string}
         */
        AssetKind: "product" | "model_photo" | "generated";
        /** AssetOut */
        AssetOut: {
            /** Byte Size */
            byte_size: number | null;
            /** Checked At */
            checked_at: string | null;
            content_type: components["schemas"]["ContentType"] | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Height */
            height: number | null;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Job Id */
            job_id: string | null;
            kind: components["schemas"]["AssetKind"];
            /** Rejection Message */
            rejection_message: string | null;
            rejection_reason: components["schemas"]["RejectionReason"] | null;
            /** Removed At */
            removed_at?: string | null;
            status: components["schemas"]["AssetStatus"];
            /** Width */
            width: number | null;
        };
        /**
         * AssetStatus
         * @enum {string}
         */
        AssetStatus: "pending" | "ready" | "rejected";
        /** AssetsResponse */
        AssetsResponse: {
            /** Assets */
            assets: components["schemas"]["AssetOut"][];
            /** Can Upload */
            can_upload: boolean;
        };
        /** BillingUsageOut */
        BillingUsageOut: {
            /** Campaign Slots */
            campaign_slots: number;
            /** Campaign Slots Used */
            campaign_slots_used: number;
            /** Connected Accounts */
            connected_accounts: number;
            /** Connected Accounts Used */
            connected_accounts_used: number;
            /** Monthly Credits */
            monthly_credits: number;
            /** Monthly Credits Granted */
            monthly_credits_granted: number;
            plan: components["schemas"]["adaura__api__routes__workspace__PlanOut"];
            subscription: components["schemas"]["SubscriptionOut"] | null;
            /** Top Up Credits */
            top_up_credits: number;
            upgrade: components["schemas"]["UpgradeOut"];
        };
        /**
         * BrandFieldsModel
         * @description Every field is optional so a partial draft can be saved and resumed.
         */
        "BrandFieldsModel-Input": {
            /** Accent Color */
            accent_color?: string | null;
            /** Brand Name */
            brand_name?: string | null;
            /** Brand Voice */
            brand_voice?: string | null;
            copy_language?: components["schemas"]["CopyLanguage"] | null;
            /** Fashion Category */
            fashion_category?: string | null;
            /** Monthly Budget */
            monthly_budget?: number | string | null;
            /** Primary Market */
            primary_market?: string | null;
            /** Product Description */
            product_description?: string | null;
            /** Target Audience */
            target_audience?: string | null;
            visual_treatment?: components["schemas"]["VisualTreatment"] | null;
        };
        /**
         * BrandFieldsModel
         * @description Every field is optional so a partial draft can be saved and resumed.
         */
        "BrandFieldsModel-Output": {
            /** Accent Color */
            accent_color?: string | null;
            /** Brand Name */
            brand_name?: string | null;
            /** Brand Voice */
            brand_voice?: string | null;
            copy_language?: components["schemas"]["CopyLanguage"] | null;
            /** Fashion Category */
            fashion_category?: string | null;
            /** Monthly Budget */
            monthly_budget?: string | null;
            /** Primary Market */
            primary_market?: string | null;
            /** Product Description */
            product_description?: string | null;
            /** Target Audience */
            target_audience?: string | null;
            visual_treatment?: components["schemas"]["VisualTreatment"] | null;
        };
        /** BrandResponse */
        BrandResponse: {
            /** Can Edit */
            can_edit: boolean;
            fields: components["schemas"]["BrandFieldsModel-Output"];
            /** Is Complete */
            is_complete: boolean;
            /** Missing Fields */
            missing_fields: string[];
            /** Return Step */
            return_step: number | null;
            /** Revision */
            revision: number;
            setup_state: components["schemas"]["SetupState"];
            /** Updated At */
            updated_at: string | null;
            /** Version */
            version: number;
        };
        /** BriefOut */
        BriefOut: {
            /** Audience */
            audience: string;
            budget: components["schemas"]["BudgetBody"];
            /** Days */
            days: number;
            /**
             * Ends On
             * Format: date
             */
            ends_on: string;
            /** Hashtags */
            hashtags: string[];
            /** Key Message */
            key_message: string;
            /** Objective */
            objective: string;
            occasion: components["schemas"]["OccasionOut"] | null;
            /** Phases */
            phases: components["schemas"]["PhaseBody"][];
            /** Placement */
            placement: string;
            /** Rationale */
            rationale: string;
            /**
             * Starts On
             * Format: date
             */
            starts_on: string;
            /** Tone */
            tone: string;
            /** Total Minor */
            total_minor: number;
        };
        /** BudgetBody */
        BudgetBody: {
            /** Amount Minor */
            amount_minor: number;
            /**
             * Currency
             * @enum {string}
             */
            currency: "USD" | "PKR" | "INR" | "BDT";
            /**
             * Kind
             * @enum {string}
             */
            kind: "daily" | "lifetime";
        };
        /** BusinessOut */
        BusinessOut: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Name */
            name: string;
        };
        /** BusinessSettingsEdit */
        BusinessSettingsEdit: {
            /** Expected Revision */
            expected_revision: number;
            region?: components["schemas"]["Region"] | null;
            /** Timezone */
            timezone?: string | null;
        };
        /** BusinessSettingsOut */
        BusinessSettingsOut: {
            /**
             * Local Date
             * Format: date
             */
            local_date: string;
            region: components["schemas"]["Region"];
            /** Revision */
            revision: number;
            /** Saved */
            saved: boolean;
            /** Timezone */
            timezone: string;
        };
        /** CampaignCreate */
        CampaignCreate: {
            /** Audience */
            audience?: string | null;
            /** Budget Kind */
            budget_kind?: ("daily" | "lifetime") | null;
            /** Budget Minor */
            budget_minor?: number | null;
            /** Currency */
            currency?: ("USD" | "PKR" | "INR" | "BDT") | null;
            /** Days */
            days?: number | null;
            /** Name */
            name: string;
            objective: components["schemas"]["Objective"];
            presentation_mode: components["schemas"]["PresentationMode"];
            /** Product Description */
            product_description?: string | null;
            /** Product Name */
            product_name: string;
            /** Starts On */
            starts_on?: string | null;
        };
        /** CampaignDetail */
        CampaignDetail: {
            /** Audience */
            audience: string | null;
            /** Brand Version */
            brand_version: number;
            /**
             * Brand Version Id
             * Format: uuid
             */
            brand_version_id: string;
            /** Budget Kind */
            budget_kind: ("daily" | "lifetime") | null;
            /** Budget Minor */
            budget_minor: number | null;
            /** Can Delete */
            can_delete: boolean;
            /** Can Edit */
            can_edit: boolean;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Created By
             * Format: uuid
             */
            created_by: string;
            /** Currency */
            currency: ("USD" | "PKR" | "INR" | "BDT") | null;
            /** Days */
            days: number | null;
            /** Editable Fields */
            editable_fields: string[];
            guide: components["schemas"]["GuideOut"];
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Name */
            name: string;
            objective: components["schemas"]["Objective"];
            /** Picture Asset Id */
            picture_asset_id: string | null;
            planned: components["schemas"]["PlannedOut"] | null;
            presentation_mode: components["schemas"]["PresentationMode"];
            /** Product Description */
            product_description: string | null;
            /** Product Name */
            product_name: string;
            /** Revision */
            revision: number;
            /** Stage */
            stage: string;
            /** Starts On */
            starts_on: string | null;
            status: components["schemas"]["CampaignStatus"];
            /** Status History */
            status_history: components["schemas"]["StatusChangeOut"][];
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
            /** Updated By */
            updated_by: string | null;
            /** Wishes Saved At */
            wishes_saved_at: string | null;
        };
        /**
         * CampaignEdit
         * @description Only the fields sent are changed. A blank description or audience clears it.
         */
        CampaignEdit: {
            /** Audience */
            audience?: string | null;
            /** Budget Kind */
            budget_kind?: ("daily" | "lifetime") | null;
            /** Budget Minor */
            budget_minor?: number | null;
            /** Currency */
            currency?: ("USD" | "PKR" | "INR" | "BDT") | null;
            /** Days */
            days?: number | null;
            /** Expected Revision */
            expected_revision: number;
            /** Name */
            name?: string | null;
            objective?: components["schemas"]["Objective"] | null;
            presentation_mode?: components["schemas"]["PresentationMode"] | null;
            /** Product Description */
            product_description?: string | null;
            /** Product Name */
            product_name?: string | null;
            /** Starts On */
            starts_on?: string | null;
        };
        /** CampaignPage */
        CampaignPage: {
            /** Campaigns */
            campaigns: components["schemas"]["CampaignSummary"][];
            /** Next Cursor */
            next_cursor: string | null;
        };
        /**
         * CampaignStatus
         * @enum {string}
         */
        CampaignStatus: "draft" | "review" | "submitting" | "submitted" | "platform_review" | "scheduled" | "active" | "paused" | "rejected" | "failed" | "completed";
        /** CampaignSummary */
        CampaignSummary: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Name */
            name: string;
            objective: components["schemas"]["Objective"];
            /** Picture Asset Id */
            picture_asset_id: string | null;
            planned: components["schemas"]["PlannedOut"] | null;
            presentation_mode: components["schemas"]["PresentationMode"];
            /** Product Name */
            product_name: string;
            /** Revision */
            revision: number;
            /** Stage */
            stage: string;
            status: components["schemas"]["CampaignStatus"];
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /** CatalogOut */
        CatalogOut: {
            /** Plans */
            plans: components["schemas"]["CatalogPlanOut"][];
        };
        /** CatalogPlanOut */
        CatalogPlanOut: {
            /** Campaign Slots */
            campaign_slots: number | null;
            /** Code */
            code: string;
            /** Connected Accounts */
            connected_accounts: number | null;
            /** Currency */
            currency: string | null;
            /**
             * Kind
             * @enum {string}
             */
            kind: "subscription" | "top_up";
            /** Monthly Credits */
            monthly_credits: number;
            /** Name */
            name: string;
            /** Price Minor */
            price_minor: number | null;
            /** Tier Rank */
            tier_rank: number | null;
            /** Top Up Credits */
            top_up_credits: number;
        };
        /** CheckoutIn */
        CheckoutIn: {
            /** Plan Code */
            plan_code: string;
        };
        /** CheckoutOut */
        CheckoutOut: {
            /** Checkout Id */
            checkout_id: string;
            /**
             * Kind
             * @enum {string}
             */
            kind: "subscription" | "top_up";
            /** Plan Code */
            plan_code: string;
            /** Transaction Id */
            transaction_id: string;
        };
        /** CompleteOut */
        CompleteOut: {
            asset: components["schemas"]["AssetOut"];
            /**
             * Job Id
             * Format: uuid
             */
            job_id: string;
        };
        /** ConsentIn */
        ConsentIn: {
            /** Confirmed */
            confirmed: boolean;
            /** Statement Version */
            statement_version: string;
        };
        /**
         * ConsentOut
         * @description The statement a member must confirm before a photo of a person is used.
         */
        ConsentOut: {
            /** Statement Version */
            statement_version: string;
            /** Text */
            text: string;
        };
        /** ContentHistoryOut */
        ContentHistoryOut: {
            /**
             * Campaign Id
             * Format: uuid
             */
            campaign_id: string;
            /** Next Cursor */
            next_cursor: string | null;
            /** Versions */
            versions: components["schemas"]["HistoryEntryOut"][];
        };
        /**
         * ContentType
         * @enum {string}
         */
        ContentType: "image/jpeg" | "image/png";
        /**
         * CopyLanguage
         * @enum {string}
         */
        CopyLanguage: "english" | "urdu" | "roman_urdu";
        /** CopyOut */
        CopyOut: {
            /** Cta */
            cta: string;
            /** Description */
            description: string;
            /** Hashtags */
            hashtags: string[];
            /** Headline */
            headline: string;
            /** Language */
            language: string;
            /** Primary Text */
            primary_text: string;
            /** Tone */
            tone: string;
        };
        /** CreativeInputOut */
        CreativeInputOut: {
            /**
             * Campaign Id
             * Format: uuid
             */
            campaign_id: string;
            /** Can Edit */
            can_edit: boolean;
            /** Images */
            images: components["schemas"]["InputImageOut"][];
            /**
             * Max Images
             * @default 5
             */
            max_images: number;
            /** Primary Asset Id */
            primary_asset_id: string | null;
            /** Revision */
            revision: number;
            /** Updated At */
            updated_at: string | null;
        };
        /** CropOut */
        CropOut: {
            /** Aspect */
            aspect: string;
            /** Focus X */
            focus_x: number;
            /** Focus Y */
            focus_y: number;
        };
        /** CropRequest */
        CropRequest: {
            /** Aspect */
            aspect: string;
            /** Expected Version */
            expected_version: number;
            /** Focus X */
            focus_x?: number | null;
            /** Focus Y */
            focus_y?: number | null;
        };
        /**
         * Decision
         * @enum {string}
         */
        Decision: "accepted" | "rejected";
        /** DecisionBody */
        DecisionBody: {
            /**
             * Decision
             * @enum {string}
             */
            decision: "approved" | "rejected";
            /** Feedback */
            feedback?: string | null;
            /** Fingerprint */
            fingerprint: string;
            /**
             * Gate
             * @enum {string}
             */
            gate: "g1" | "g2" | "g3" | "g4" | "g5";
            /** Target Version */
            target_version: number;
        };
        /** DecisionOut */
        DecisionOut: {
            approval: components["schemas"]["ApprovalOut"];
            /** Job Id */
            job_id: string | null;
            /** Stage */
            stage: string;
        };
        /** DeletedOut */
        DeletedOut: {
            /** Counts Until */
            counts_until: string | null;
        };
        /**
         * DeletionOut
         * @description What deleting would do now. ``counts_until`` says how long the campaign would still count
         *     against the plan's limit; null means that its place is free at once.
         */
        DeletionOut: {
            /** Blocked By */
            blocked_by: ("campaign_live" | "work_in_progress") | null;
            /** Counts Until */
            counts_until: string | null;
            /** Revision */
            revision: number;
        };
        /** DescriptionOut */
        DescriptionOut: {
            /** Appearance */
            appearance: string | null;
            /** Direction */
            direction: string;
            pose: components["schemas"]["Pose"];
        };
        /**
         * EditRequest
         * @description A field left out keeps its value. The language and the tone are not editable.
         */
        EditRequest: {
            /** Cta */
            cta?: string | null;
            /** Description */
            description?: string | null;
            /** Expected Version */
            expected_version: number;
            /** Hashtags */
            hashtags?: string[] | null;
            /** Headline */
            headline?: string | null;
            /** Primary Text */
            primary_text?: string | null;
        };
        /** EmailPreferencesChange */
        EmailPreferencesChange: {
            /** Occasions */
            occasions: boolean;
        };
        /** EmailPreferencesOut */
        EmailPreferencesOut: {
            /** Address Blocked */
            address_blocked: boolean;
            /** Can Receive */
            can_receive: boolean;
            /** Occasions */
            occasions: boolean;
            /** Sending */
            sending: boolean;
        };
        /**
         * FailureReason
         * @enum {string}
         */
        FailureReason: "timeout" | "unreachable" | "blocked_address" | "robots_disallowed" | "not_html" | "too_large" | "too_little_text" | "http_error";
        /** FittingDecisionRequest */
        FittingDecisionRequest: {
            decision: components["schemas"]["Decision"];
            /** Expected Revision */
            expected_revision: number;
        };
        /** FittingItemOut */
        FittingItemOut: {
            /**
             * Campaign Id
             * Format: uuid
             */
            campaign_id: string;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Decided At */
            decided_at: string | null;
            /** Decided By */
            decided_by: string | null;
            /** Failure Code */
            failure_code: string | null;
            /** Failure Message */
            failure_message: string | null;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /**
             * Job Id
             * Format: uuid
             */
            job_id: string;
            /** Matches Campaign */
            matches_campaign: boolean;
            /**
             * Model Id
             * Format: uuid
             */
            model_id: string;
            /**
             * Product Asset Id
             * Format: uuid
             */
            product_asset_id: string;
            /** Result Asset Id */
            result_asset_id: string | null;
            /** Revision */
            revision: number;
            status: components["schemas"]["FittingStatus"];
        };
        /** FittingOut */
        FittingOut: {
            /**
             * Campaign Id
             * Format: uuid
             */
            campaign_id: string;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Decided At */
            decided_at: string | null;
            /** Decided By */
            decided_by: string | null;
            /** Failure Code */
            failure_code: string | null;
            /** Failure Message */
            failure_message: string | null;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /**
             * Job Id
             * Format: uuid
             */
            job_id: string;
            /**
             * Model Id
             * Format: uuid
             */
            model_id: string;
            /**
             * Product Asset Id
             * Format: uuid
             */
            product_asset_id: string;
            /** Result Asset Id */
            result_asset_id: string | null;
            /** Revision */
            revision: number;
            status: components["schemas"]["FittingStatus"];
        };
        /**
         * FittingStatus
         * @enum {string}
         */
        FittingStatus: "generating" | "generated" | "accepted" | "rejected" | "superseded" | "failed";
        /** FittingsOut */
        FittingsOut: {
            /**
             * Campaign Id
             * Format: uuid
             */
            campaign_id: string;
            /** Campaign Revision */
            campaign_revision: number;
            /** Can Decide */
            can_decide: boolean;
            /** Can Edit */
            can_edit: boolean;
            /** Fittings */
            fittings: components["schemas"]["FittingItemOut"][];
            model: components["schemas"]["ModelOut"] | null;
            /** Presentation Mode */
            presentation_mode: string;
            /** Primary Asset Id */
            primary_asset_id: string | null;
            readiness: components["schemas"]["ReadinessOut"];
        };
        /** FormatCheckOut */
        FormatCheckOut: {
            /** Findings */
            findings: {
                [key: string]: unknown;
            }[];
            /** Outcome */
            outcome: string;
            /** Profile */
            profile: string;
        };
        /** GenerateModelOut */
        GenerateModelOut: {
            /**
             * Job Id
             * Format: uuid
             */
            job_id: string;
            model: components["schemas"]["ModelOut"];
        };
        /** GenerateModelRequest */
        GenerateModelRequest: {
            /** Appearance */
            appearance?: string | null;
            /** Direction */
            direction: string;
            /** Display Name */
            display_name: string;
            /** Pose */
            pose: string;
            /** Rate Version */
            rate_version?: number | null;
        };
        /** GenerationRequest */
        GenerationRequest: {
            /** Expected Revision */
            expected_revision: number;
            /** Quote Token */
            quote_token?: string | null;
            /** Scene */
            scene?: string | null;
            /** Target Visuals */
            target_visuals?: number | null;
            /** Tones */
            tones?: string[] | null;
        };
        /**
         * GuideOut
         * @description Guided mode (FR-031): every stage, what it needs and the next action.
         */
        GuideOut: {
            /** Next Action */
            next_action: string;
            /** Stages */
            stages: components["schemas"]["GuideStageOut"][];
        };
        /** GuideStageOut */
        GuideStageOut: {
            /** Explanation */
            explanation: string;
            /** Key */
            key: string;
            /** Required Inputs */
            required_inputs: string[];
            /** State */
            state: string;
            /** Title */
            title: string;
        };
        /** HTTPValidationError */
        HTTPValidationError: {
            /** Detail */
            detail?: components["schemas"]["ValidationError"][];
        };
        /** Health */
        Health: {
            /**
             * Service
             * @constant
             */
            service: "adaura-api";
            /**
             * Status
             * @constant
             */
            status: "ok";
        };
        /** HistoryEntryOut */
        HistoryEntryOut: {
            action: components["schemas"]["Action"] | null;
            /** Current */
            current: boolean;
            /**
             * Item Id
             * Format: uuid
             */
            item_id: string;
            kind: components["schemas"]["ItemKind"];
            /** Operation Id */
            operation_id: string | null;
            /**
             * Set Id
             * Format: uuid
             */
            set_id: string;
            set_status: components["schemas"]["SetStatus"];
            /** Shown */
            shown: boolean;
            /** Slot */
            slot: number;
            version: components["schemas"]["VersionOut"];
        };
        /** InputImageOut */
        InputImageOut: {
            /**
             * Asset Id
             * Format: uuid
             */
            asset_id: string;
            /** Is Primary */
            is_primary: boolean;
            /** Position */
            position: number;
        };
        /** InstructRequest */
        InstructRequest: {
            /** Expected Version */
            expected_version: number;
            /** Instruction */
            instruction: string;
            /** Rate Version */
            rate_version?: number | null;
        };
        /** InvitationOut */
        InvitationOut: {
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Email */
            email: string;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /**
             * Role
             * @enum {string}
             */
            role: "owner" | "editor" | "viewer";
            /**
             * State
             * @enum {string}
             */
            state: "pending" | "accepted" | "revoked" | "expired";
        };
        /** InvitationResponse */
        InvitationResponse: {
            invitation: components["schemas"]["InvitationOut"];
        };
        /** InvitationsResponse */
        InvitationsResponse: {
            /** Invitations */
            invitations: components["schemas"]["InvitationOut"][];
        };
        /** InviteRequest */
        InviteRequest: {
            /** Email */
            email: string;
            /**
             * Role
             * @enum {string}
             */
            role: "owner" | "editor" | "viewer";
        };
        /** ItemHistoryOut */
        ItemHistoryOut: {
            /**
             * Item Id
             * Format: uuid
             */
            item_id: string;
            /** Versions */
            versions: components["schemas"]["HistoryEntryOut"][];
        };
        /**
         * ItemKind
         * @enum {string}
         */
        ItemKind: "visual" | "copy";
        /** ItemOut */
        ItemOut: {
            /** Failure Code */
            failure_code: string | null;
            /** Failure Message */
            failure_message: string | null;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            kind: components["schemas"]["ItemKind"];
            operation: components["schemas"]["OperationOut"] | null;
            review: components["schemas"]["ItemReviewOut"] | null;
            /** Revision */
            revision: number;
            /** Selected */
            selected: boolean;
            /** Slot */
            slot: number;
            status: components["schemas"]["ItemStatus"];
            /** Treatment */
            treatment: string | null;
            version: components["schemas"]["VersionOut"] | null;
            /** Will Drop */
            will_drop: string[];
        };
        /**
         * ItemReviewOut
         * @description The latest review of the version an item shows, in short. ``GET …/reviews`` has the
         *     explanation, the findings and the recommendation.
         */
        ItemReviewOut: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Score */
            score: number | null;
            /** Status */
            status: string;
        };
        /**
         * ItemStatus
         * @enum {string}
         */
        ItemStatus: "pending" | "ready" | "failed" | "blocked";
        /** JobResponse */
        JobResponse: {
            /** Attempt */
            attempt: number;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Description */
            description: string;
            /** Finished At */
            finished_at: string | null;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Kind */
            kind: string;
            status: components["schemas"]["JobStatus"];
            /** User Message */
            user_message: string | null;
        };
        /**
         * JobStatus
         * @enum {string}
         */
        JobStatus: "queued" | "running" | "waiting_for_decision" | "retrying" | "succeeded" | "failed";
        /** MeResponse */
        MeResponse: {
            business: components["schemas"]["BusinessOut"];
            /** Capabilities */
            capabilities: string[];
            /**
             * Role
             * @enum {string}
             */
            role: "owner" | "editor" | "viewer";
            user: components["schemas"]["UserOut"];
        };
        /** MembersResponse */
        MembersResponse: {
            /** Members */
            members: components["schemas"]["MembershipOut"][];
        };
        /** MembershipOut */
        MembershipOut: {
            /** Display Name */
            display_name: string | null;
            /** Email */
            email: string | null;
            /**
             * Membership Id
             * Format: uuid
             */
            membership_id: string;
            /** Revision */
            revision: number;
            /**
             * Role
             * @enum {string}
             */
            role: "owner" | "editor" | "viewer";
            /**
             * State
             * @enum {string}
             */
            state: "active" | "removed";
            /**
             * User Id
             * Format: uuid
             */
            user_id: string;
        };
        /** MembershipResponse */
        MembershipResponse: {
            membership: components["schemas"]["MembershipOut"];
        };
        /** ModelOut */
        ModelOut: {
            /** Archived At */
            archived_at: string | null;
            /** Asset Id */
            asset_id: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            description: components["schemas"]["DescriptionOut"] | null;
            /** Display Name */
            display_name: string;
            /** Failure Code */
            failure_code: string | null;
            /** Failure Message */
            failure_message: string | null;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Job Id */
            job_id: string | null;
            /** Revision */
            revision: number;
            source: components["schemas"]["ModelSource"];
            status: components["schemas"]["ModelStatus"];
            /** Usable */
            usable: boolean;
        };
        /**
         * ModelSource
         * @enum {string}
         */
        ModelSource: "uploaded" | "generated";
        /**
         * ModelStatus
         * @enum {string}
         */
        ModelStatus: "generating" | "ready" | "failed";
        /** ModelsResponse */
        ModelsResponse: {
            /** Can Edit */
            can_edit: boolean;
            /** Models */
            models: components["schemas"]["ModelOut"][];
        };
        /** NotificationChange */
        NotificationChange: {
            /**
             * Read
             * @constant
             */
            read: true;
        };
        /** NotificationOut */
        NotificationOut: {
            /** Body */
            body: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Job Id */
            job_id: string | null;
            /** Kind */
            kind: string;
            /** Link */
            link: string | null;
            /** Read At */
            read_at: string | null;
            /** Title */
            title: string;
        };
        /** NotificationsResponse */
        NotificationsResponse: {
            /** Notifications */
            notifications: components["schemas"]["NotificationOut"][];
        };
        /**
         * Objective
         * @description D25 working default: a subset of Meta's outcome objectives for a single-image Feed ad.
         * @enum {string}
         */
        Objective: "awareness" | "traffic" | "engagement" | "sales";
        /** OccasionCreate */
        OccasionCreate: {
            /** Ends On */
            ends_on?: string | null;
            /** Hashtags */
            hashtags?: string[];
            /**
             * Lead Days
             * @default 14
             */
            lead_days: number;
            /** Name */
            name: string;
            /** Note */
            note?: string | null;
            region?: components["schemas"]["Region"] | null;
            /**
             * Starts On
             * Format: date
             */
            starts_on: string;
        };
        /** OccasionOut */
        OccasionOut: {
            /** Custom */
            custom: boolean;
            /**
             * Date
             * Format: date
             */
            date: string;
            /** Name */
            name: string;
            /**
             * Occasion Id
             * Format: uuid
             */
            occasion_id: string;
            /** Occurrence */
            occurrence: string;
        };
        /** OccasionPage */
        OccasionPage: {
            /** Occasions */
            occasions: components["schemas"]["OccurrenceOut"][];
            region: components["schemas"]["Region"];
            /** Timezone */
            timezone: string;
            /**
             * Today
             * Format: date
             */
            today: string;
            /**
             * Window End
             * Format: date
             */
            window_end: string;
            /**
             * Window Start
             * Format: date
             */
            window_start: string;
        };
        /** OccurrenceOut */
        OccurrenceOut: {
            /** Adjustable */
            adjustable: boolean;
            /** Custom */
            custom: boolean;
            /**
             * Date
             * Format: date
             */
            date: string;
            /** Days Remaining */
            days_remaining: number;
            /** End Date */
            end_date: string | null;
            /** Estimated Date */
            estimated_date: string | null;
            /** Hashtags */
            hashtags: string[];
            /** Key */
            key: string | null;
            /** Kind */
            kind: string;
            /** Lead Days */
            lead_days: number;
            /** Method */
            method: string | null;
            /** Name */
            name: string;
            /** Note */
            note: string | null;
            /**
             * Occasion Id
             * Format: uuid
             */
            occasion_id: string;
            /** Occurrence */
            occurrence: string;
            /** Regions */
            regions: components["schemas"]["Region"][];
            /**
             * Source
             * @enum {string}
             */
            source: "fixed" | "estimate" | "maintained" | "override" | "custom" | "season";
            /**
             * Status
             * @enum {string}
             */
            status: "upcoming" | "today" | "ongoing" | "past";
            timing: components["schemas"]["TimingOut"] | null;
            /** Tone */
            tone: string;
        };
        /**
         * OperationOut
         * @description The newest studio action on an item.
         */
        OperationOut: {
            /** Action */
            action: string;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Failure Code */
            failure_code: string | null;
            /** Failure Message */
            failure_message: string | null;
            /** Finished At */
            finished_at: string | null;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /**
             * Job Id
             * Format: uuid
             */
            job_id: string;
            /** Status */
            status: string;
        };
        /** OverlayOut */
        OverlayOut: {
            /** Kind */
            kind: string;
            /** Spot */
            spot: string | null;
            /** Text */
            text: string;
        };
        /** OverlayRequest */
        OverlayRequest: {
            /** Expected Version */
            expected_version: number;
            /** Kind */
            kind: string;
            /** Percent */
            percent?: number | null;
            /** Spot */
            spot?: string | null;
            /** Text */
            text?: string | null;
        };
        /** OverrideIn */
        OverrideIn: {
            /**
             * Date
             * Format: date
             */
            date: string;
            /** Occurrence */
            occurrence: string;
        };
        /** OverrideOut */
        OverrideOut: {
            /**
             * Date
             * Format: date
             */
            date: string;
            /**
             * Estimated Date
             * Format: date
             */
            estimated_date: string;
            /**
             * Occasion Id
             * Format: uuid
             */
            occasion_id: string;
            /** Occurrence */
            occurrence: string;
        };
        /** PhaseBody */
        PhaseBody: {
            /** Ads Per Week */
            ads_per_week: number;
            /** Allocation Minor */
            allocation_minor: number;
            /**
             * Ends On
             * Format: date
             */
            ends_on: string;
            /**
             * Focus
             * @default
             */
            focus: string;
            /** Name */
            name: string;
            /**
             * Starts On
             * Format: date
             */
            starts_on: string;
        };
        /** PhaseOut */
        PhaseOut: {
            /** Focus */
            focus: string;
            /** Label */
            label: string;
            /**
             * On
             * Format: date
             */
            on: string;
        };
        /** PlanAccepted */
        PlanAccepted: {
            /**
             * Job Id
             * Format: uuid
             */
            job_id: string;
            /** Stage */
            stage: string;
        };
        /** PlanChangeIn */
        PlanChangeIn: {
            /**
             * Kind
             * @enum {string}
             */
            kind: "upgrade" | "downgrade" | "keep";
            /** Plan Code */
            plan_code: string;
        };
        /** PlanChangeOut */
        PlanChangeOut: {
            /** Credits Added */
            credits_added: number;
            /** Currency */
            currency: string | null;
            /** Due Now Minor */
            due_now_minor: number;
            /**
             * Kind
             * @enum {string}
             */
            kind: "upgrade" | "downgrade" | "keep";
            /** Monthly Credits */
            monthly_credits: number;
            /** Over Limits */
            over_limits: ("campaign_slots" | "connected_accounts")[];
            /** Plan Code */
            plan_code: string;
            /** Plan Name */
            plan_name: string;
            /** Price Minor */
            price_minor: number | null;
            /** Renews At */
            renews_at: string | null;
            /** Starts At */
            starts_at: string | null;
        };
        /** PlanChangedOut */
        PlanChangedOut: {
            /**
             * Kind
             * @enum {string}
             */
            kind: "upgrade" | "downgrade" | "keep";
            /** Plan Code */
            plan_code: string;
            /** Starts At */
            starts_at: string | null;
        };
        /**
         * PlanEdit
         * @description Only the fields sent change. Objective, occasion and placement come from the campaign.
         */
        PlanEdit: {
            /** Audience */
            audience?: string | null;
            budget?: components["schemas"]["BudgetBody"] | null;
            /** Ends On */
            ends_on?: string | null;
            /** Hashtags */
            hashtags?: string[] | null;
            /** Key Message */
            key_message?: string | null;
            /** Phases */
            phases?: components["schemas"]["PhaseBody"][] | null;
            /** Starts On */
            starts_on?: string | null;
            /** Tone */
            tone?: string | null;
        };
        /** PlanList */
        PlanList: {
            /** Decisions */
            decisions: components["schemas"]["ApprovalOut"][];
            /** Versions */
            versions: components["schemas"]["PlanSummary"][];
        };
        /**
         * PlanStart
         * @description Every field is optional guidance for the draft. What is left out is taken from the
         *     campaign's own brief.
         */
        PlanStart: {
            /** Audience */
            audience?: string | null;
            /** Budget Kind */
            budget_kind?: ("daily" | "lifetime") | null;
            /** Budget Minor */
            budget_minor?: number | null;
            /** Currency */
            currency?: ("USD" | "PKR" | "INR" | "BDT") | null;
            /** Days */
            days?: number | null;
            /** Notes */
            notes?: string | null;
            /** Occasion Id */
            occasion_id?: string | null;
            /** Occurrence */
            occurrence?: string | null;
            /** Starts On */
            starts_on?: string | null;
        };
        /** PlanSummary */
        PlanSummary: {
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Created By */
            created_by: string | null;
            /** Fingerprint */
            fingerprint: string;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Source */
            source: string;
            /** Version */
            version: number;
        };
        /**
         * PlannedOut
         * @description Dates and total spend: the plan's once there is one, the brief's before that. What
         *     neither says is null.
         */
        PlannedOut: {
            /** Currency */
            currency: string | null;
            /** Ends On */
            ends_on: string | null;
            /**
             * Source
             * @enum {string}
             */
            source: "plan" | "brief";
            /** Starts On */
            starts_on: string | null;
            /** Total Minor */
            total_minor: number | null;
        };
        /** PortalOut */
        PortalOut: {
            /** Url */
            url: string;
        };
        /**
         * Pose
         * @enum {string}
         */
        Pose: "standing_front" | "standing_three_quarter";
        /** PrefillOut */
        PrefillOut: {
            /** Based On Campaign Id */
            based_on_campaign_id: string | null;
            /** Brand Complete */
            brand_complete: boolean;
            /** Name */
            name: string | null;
            objective: components["schemas"]["Objective"] | null;
            presentation_mode: components["schemas"]["PresentationMode"] | null;
            /** Product Description */
            product_description: string | null;
            /** Product Name */
            product_name: string | null;
            /** Sources */
            sources: {
                [key: string]: "brand" | "history";
            };
        };
        /**
         * PresentationMode
         * @enum {string}
         */
        PresentationMode: "on_model" | "product_only";
        /** QuoteLineOut */
        QuoteLineOut: {
            /** Credits */
            credits: number;
            /** Operation */
            operation: string;
            /** Rate Version */
            rate_version: number;
            /** Unit Credits */
            unit_credits: number;
            /** Units */
            units: number;
        };
        /** QuoteOut */
        QuoteOut: {
            /** Affordable */
            affordable: boolean;
            /** Available */
            available: number;
            /** Credits */
            credits: number;
            /** Operation */
            operation: string;
            /** Rate Version */
            rate_version: number;
        };
        /** RateOut */
        RateOut: {
            /** Credits */
            credits: number;
            /** Operation */
            operation: string;
            /** Rate Version */
            rate_version: number;
        };
        /** RatesOut */
        RatesOut: {
            /** Rates */
            rates: components["schemas"]["RateOut"][];
        };
        /** Readiness */
        Readiness: {
            /** Postgres */
            postgres: boolean;
            /** Redis */
            redis: boolean;
            /**
             * Status
             * @enum {string}
             */
            status: "ready" | "unavailable";
        };
        /**
         * ReadinessOut
         * @description What content generation still needs from this step.
         */
        ReadinessOut: {
            /** Accepted Fitting Id */
            accepted_fitting_id: string | null;
            /** Missing */
            missing: string[];
            /** Ready */
            ready: boolean;
        };
        /** RecommendationDecision */
        RecommendationDecision: {
            /**
             * Decision
             * @enum {string}
             */
            decision: "accepted" | "rejected";
            /** Rate Version */
            rate_version?: number | null;
        };
        /** RecommendationDecisionOut */
        RecommendationDecisionOut: {
            action: components["schemas"]["ActionOut"] | null;
            /**
             * Decision
             * @enum {string}
             */
            decision: "accepted" | "rejected";
            /**
             * Review Id
             * Format: uuid
             */
            review_id: string;
        };
        /**
         * RecommendationOut
         * @description The one improvement a review recommends (FR-075).
         */
        RecommendationOut: {
            /** Decision */
            decision: string | null;
            /** Kind */
            kind: string;
            /** Operation */
            operation: string;
            /** Text */
            text: string;
        };
        /** ReferenceOut */
        ReferenceOut: {
            /** Excerpt */
            excerpt: string | null;
            /** Failure Message */
            failure_message: string | null;
            failure_reason: components["schemas"]["FailureReason"] | null;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Job Id */
            job_id: string | null;
            /** Position */
            position: number;
            /** Retrieved At */
            retrieved_at: string | null;
            status: components["schemas"]["ReferenceStatus"];
            /** Url */
            url: string;
        };
        /**
         * ReferenceStatus
         * @enum {string}
         */
        ReferenceStatus: "pending" | "ready" | "failed";
        /** ReferencesResponse */
        ReferencesResponse: {
            /** Can Edit */
            can_edit: boolean;
            /**
             * Max References
             * @default 3
             */
            max_references: number;
            /** References */
            references: components["schemas"]["ReferenceOut"][];
        };
        /** RegenerateRequest */
        RegenerateRequest: {
            /** Expected Version */
            expected_version: number;
            /** Guidance */
            guidance?: string | null;
            /** Rate Version */
            rate_version?: number | null;
            /** Tone */
            tone?: string | null;
        };
        /**
         * Region
         * @enum {string}
         */
        Region: "PK" | "IN" | "BD";
        /**
         * RejectionReason
         * @enum {string}
         */
        RejectionReason: "unsupported_type" | "too_large" | "too_small" | "too_many_pixels" | "corrupt" | "missing_upload" | "storage_unavailable";
        /** RequestFittingOut */
        RequestFittingOut: {
            fitting: components["schemas"]["FittingOut"];
            /**
             * Job Id
             * Format: uuid
             */
            job_id: string;
        };
        /** RequestFittingRequest */
        RequestFittingRequest: {
            /** Rate Version */
            rate_version?: number | null;
        };
        /** RequestGenerationOut */
        RequestGenerationOut: {
            /**
             * Job Id
             * Format: uuid
             */
            job_id: string;
            set: components["schemas"]["SetDetailOut"];
        };
        /** RestoreRequest */
        RestoreRequest: {
            /** Expected Version */
            expected_version: number;
            /**
             * Version Id
             * Format: uuid
             */
            version_id: string;
        };
        /** RetryMissingRequest */
        RetryMissingRequest: {
            /** Expected Revision */
            expected_revision: number;
            /** Quote Token */
            quote_token?: string | null;
        };
        /** ReviewEntryOut */
        ReviewEntryOut: {
            /**
             * Item Id
             * Format: uuid
             */
            item_id: string;
            kind: components["schemas"]["ItemKind"];
            /** Prioritized */
            prioritized: boolean;
            review: components["schemas"]["ReviewOut"];
            /**
             * Set Id
             * Format: uuid
             */
            set_id: string;
            /** Slot */
            slot: number;
            /** Version Number */
            version_number: number;
        };
        /** ReviewListOut */
        ReviewListOut: {
            /**
             * Campaign Id
             * Format: uuid
             */
            campaign_id: string;
            /** Reviews */
            reviews: components["schemas"]["ReviewEntryOut"][];
            /** Unreviewed */
            unreviewed: number;
        };
        /** ReviewOut */
        ReviewOut: {
            /** Brand Findings */
            brand_findings: {
                [key: string]: unknown;
            } | null;
            /** Brand Version */
            brand_version: number;
            /** Channel Findings */
            channel_findings: {
                [key: string]: unknown;
            } | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Criteria */
            criteria: {
                [key: string]: unknown;
            } | null;
            /** Explanation */
            explanation: string | null;
            /** Failure Code */
            failure_code: string | null;
            /** Failure Message */
            failure_message: string | null;
            /** Finished At */
            finished_at: string | null;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Number */
            number: number;
            /**
             * Plan Version Id
             * Format: uuid
             */
            plan_version_id: string;
            /** Policy Checklist */
            policy_checklist: string | null;
            /** Policy Flags */
            policy_flags: {
                [key: string]: unknown;
            }[];
            /** Policy Label */
            policy_label: string;
            recommendation: components["schemas"]["RecommendationOut"] | null;
            /** Retry At */
            retry_at: string | null;
            /** Reused */
            reused: boolean;
            /** Score */
            score: number | null;
            /** Status */
            status: string;
            /**
             * Version Id
             * Format: uuid
             */
            version_id: string;
        };
        /** ReviewQueuedOut */
        ReviewQueuedOut: {
            /**
             * Job Id
             * Format: uuid
             */
            job_id: string;
            /**
             * Review Id
             * Format: uuid
             */
            review_id: string;
        };
        /** ReviewRequest */
        ReviewRequest: {
            /**
             * Version Id
             * Format: uuid
             */
            version_id: string;
        };
        /** RoleChangeRequest */
        RoleChangeRequest: {
            /** Expected Revision */
            expected_revision: number;
            /**
             * Role
             * @enum {string}
             */
            role: "owner" | "editor" | "viewer";
        };
        /** SaveBrandRequest */
        SaveBrandRequest: {
            /**
             * Action
             * @default save
             * @enum {string}
             */
            action: "save" | "skip" | "finish";
            /** Expected Revision */
            expected_revision: number;
            fields?: components["schemas"]["BrandFieldsModel-Input"];
            /** Return Step */
            return_step?: number | null;
        };
        /** SaveCreativeInputRequest */
        SaveCreativeInputRequest: {
            /** Asset Ids */
            asset_ids: string[];
            /** Expected Revision */
            expected_revision: number;
            /**
             * Primary Asset Id
             * Format: uuid
             */
            primary_asset_id: string;
        };
        /** SaveReferencesRequest */
        SaveReferencesRequest: {
            /** Urls */
            urls: string[];
        };
        /** SelectModelRequest */
        SelectModelRequest: {
            /** Expected Revision */
            expected_revision: number;
            /** Model Id */
            model_id: string | null;
        };
        /** SelectionChangedOut */
        SelectionChangedOut: {
            /** Approval Withdrawn */
            approval_withdrawn: boolean;
            /** Approved */
            approved: boolean;
            /** Blockers */
            blockers: string[];
            /**
             * Campaign Id
             * Format: uuid
             */
            campaign_id: string;
            copy_text: components["schemas"]["SideOut"];
            /** Decisions */
            decisions: components["schemas"]["ApprovalOut"][];
            /** Destination Url */
            destination_url: string | null;
            /** Fingerprint */
            fingerprint: string | null;
            /** Id */
            id: string | null;
            /** Prioritized Review Id */
            prioritized_review_id: string | null;
            /** Ready For Approval */
            ready_for_approval: boolean;
            /** Revision */
            revision: number;
            /** Stage */
            stage: string;
            visual: components["schemas"]["SideOut"];
        };
        /** SelectionOut */
        SelectionOut: {
            /** Approved */
            approved: boolean;
            /** Blockers */
            blockers: string[];
            /**
             * Campaign Id
             * Format: uuid
             */
            campaign_id: string;
            copy_text: components["schemas"]["SideOut"];
            /** Decisions */
            decisions: components["schemas"]["ApprovalOut"][];
            /** Destination Url */
            destination_url: string | null;
            /** Fingerprint */
            fingerprint: string | null;
            /** Id */
            id: string | null;
            /** Prioritized Review Id */
            prioritized_review_id: string | null;
            /** Ready For Approval */
            ready_for_approval: boolean;
            /** Revision */
            revision: number;
            /** Stage */
            stage: string;
            visual: components["schemas"]["SideOut"];
        };
        /**
         * SelectionRequest
         * @description What is left out keeps what it has.
         */
        SelectionRequest: {
            /** Copy Version Id */
            copy_version_id?: string | null;
            /** Destination Url */
            destination_url?: string | null;
            /** Expected Revision */
            expected_revision: number;
            /** Visual Version Id */
            visual_version_id?: string | null;
        };
        /** SetDetailOut */
        SetDetailOut: {
            /**
             * Campaign Id
             * Format: uuid
             */
            campaign_id: string;
            /** Can Edit */
            can_edit: boolean;
            /** Copy Ready */
            copy_ready: number;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Current */
            current: boolean;
            /** Failure Code */
            failure_code: string | null;
            /** Failure Message */
            failure_message: string | null;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Items */
            items: components["schemas"]["ItemOut"][];
            /**
             * Job Id
             * Format: uuid
             */
            job_id: string;
            /** Language */
            language: string;
            /** Missing Copy */
            missing_copy: boolean;
            /** Missing Visual Slots */
            missing_visual_slots: number[];
            retry_quote: components["schemas"]["SetQuoteOut"] | null;
            /** Revision */
            revision: number;
            /** Scene */
            scene: string | null;
            status: components["schemas"]["SetStatus"];
            /** Target Visuals */
            target_visuals: number;
            /** Tones */
            tones: string[];
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
            /** Visuals Ready */
            visuals_ready: number;
        };
        /** SetOut */
        SetOut: {
            /**
             * Campaign Id
             * Format: uuid
             */
            campaign_id: string;
            /** Copy Ready */
            copy_ready: number;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Current */
            current: boolean;
            /** Failure Code */
            failure_code: string | null;
            /** Failure Message */
            failure_message: string | null;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /**
             * Job Id
             * Format: uuid
             */
            job_id: string;
            /** Language */
            language: string;
            /** Revision */
            revision: number;
            /** Scene */
            scene: string | null;
            status: components["schemas"]["SetStatus"];
            /** Target Visuals */
            target_visuals: number;
            /** Tones */
            tones: string[];
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
            /** Visuals Ready */
            visuals_ready: number;
        };
        /** SetQuoteOut */
        SetQuoteOut: {
            /** Affordable */
            affordable: boolean;
            /** Available */
            available: number;
            /** Credits */
            credits: number;
            /** Lines */
            lines: components["schemas"]["QuoteLineOut"][];
            /** Max Affordable Target */
            max_affordable_target: number;
            /** Quote Token */
            quote_token: string;
            /** Target Visuals */
            target_visuals: number;
        };
        /**
         * SetStatus
         * @enum {string}
         */
        SetStatus: "running" | "complete" | "partial" | "failed" | "stale";
        /** SetsOut */
        SetsOut: {
            /**
             * Campaign Id
             * Format: uuid
             */
            campaign_id: string;
            /** Sets */
            sets: components["schemas"]["SetOut"][];
        };
        /**
         * SetupState
         * @enum {string}
         */
        SetupState: "not_started" | "deferred" | "complete";
        /**
         * SideOut
         * @description One side of the selection. Read the review in full from the review list.
         */
        SideOut: {
            /** Item Id */
            item_id: string | null;
            /** Review Id */
            review_id: string | null;
            /** Review Status */
            review_status: string | null;
            /** Score */
            score: number | null;
            /** Version Id */
            version_id: string | null;
        };
        /** StatusChangeOut */
        StatusChangeOut: {
            /**
             * Changed At
             * Format: date-time
             */
            changed_at: string;
            /** Changed By */
            changed_by: string | null;
            from_status: components["schemas"]["CampaignStatus"] | null;
            to_status: components["schemas"]["CampaignStatus"];
        };
        /** SubscriptionOut */
        SubscriptionOut: {
            /** Current Period End */
            current_period_end: string | null;
            /** Next Billed At */
            next_billed_at: string | null;
            /** Renewal Failed At */
            renewal_failed_at: string | null;
            /** Scheduled Change */
            scheduled_change: ("cancel" | "pause" | "resume") | null;
            /** Scheduled Change At */
            scheduled_change_at: string | null;
            /**
             * Status
             * @enum {string}
             */
            status: "trialing" | "active" | "past_due" | "paused" | "canceled";
            waiting_plan: components["schemas"]["WaitingPlanOut"] | null;
        };
        /** TimingOut */
        TimingOut: {
            /** Ads Per Week */
            ads_per_week: number;
            /** Compressed */
            compressed: boolean;
            /** Phases */
            phases: components["schemas"]["PhaseOut"][];
            /**
             * Suggested Start
             * Format: date
             */
            suggested_start: string;
            /** Tone */
            tone: string;
        };
        /** TopUpIn */
        TopUpIn: {
            /** Code */
            code: string;
        };
        /** UnsubscribeRequest */
        UnsubscribeRequest: {
            /** Token */
            token: string;
        };
        /** UnsubscribeResponse */
        UnsubscribeResponse: {
            /** Business Name */
            business_name: string;
            /** Kind */
            kind: string;
        };
        /** UpgradeOut */
        UpgradeOut: {
            /**
             * Kind
             * @enum {string}
             */
            kind: "none" | "next" | "highest" | "subscribe";
            /** Plan Code */
            plan_code: string | null;
            /** Reached */
            reached: ("campaign_slots" | "connected_accounts" | "credits")[];
        };
        /** UploadIntentOut */
        UploadIntentOut: {
            asset: components["schemas"]["AssetOut"];
            /**
             * Expires At
             * Format: date-time
             */
            expires_at: string;
            /**
             * Max Bytes
             * @default 10485760
             */
            max_bytes: number;
            upload: components["schemas"]["UploadTarget"];
        };
        /** UploadIntentRequest */
        UploadIntentRequest: {
            /** Byte Size */
            byte_size: number;
            /** Content Type */
            content_type: string;
            /**
             * Kind
             * @default product
             * @enum {string}
             */
            kind: "product" | "model_photo";
        };
        /** UploadModelRequest */
        UploadModelRequest: {
            /**
             * Asset Id
             * Format: uuid
             */
            asset_id: string;
            consent: components["schemas"]["ConsentIn"];
            /** Display Name */
            display_name: string;
        };
        /**
         * UploadTarget
         * @description Send the file bytes with this method and these headers. The link accepts one new file.
         */
        UploadTarget: {
            /** Headers */
            headers: {
                [key: string]: string;
            };
            /**
             * Method
             * @default PUT
             * @constant
             */
            method: "PUT";
            /** Url */
            url: string;
        };
        /** UsageOut */
        UsageOut: {
            /** Campaign Slots */
            campaign_slots: number;
            /** Campaign Slots Used */
            campaign_slots_used: number;
            /** Connected Accounts */
            connected_accounts: number;
            /** Connected Accounts Used */
            connected_accounts_used: number;
            /** Monthly Credits */
            monthly_credits: number;
            /** Monthly Credits Granted */
            monthly_credits_granted: number;
            plan: components["schemas"]["adaura__api__routes__workspace__PlanOut"];
            /** Top Up Credits */
            top_up_credits: number;
        };
        /** UserOut */
        UserOut: {
            /** Display Name */
            display_name: string | null;
            /** Email */
            email: string | null;
            /**
             * Id
             * Format: uuid
             */
            id: string;
        };
        /** ValidationError */
        ValidationError: {
            /** Context */
            ctx?: Record<string, never>;
            /** Input */
            input?: unknown;
            /** Location */
            loc: (string | number)[];
            /** Message */
            msg: string;
            /** Error Type */
            type: string;
        };
        /** VersionOut */
        VersionOut: {
            /** Aspect */
            aspect: string | null;
            /** Asset Id */
            asset_id: string | null;
            copy_text: components["schemas"]["CopyOut"] | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Created By */
            created_by: string | null;
            crop: components["schemas"]["CropOut"] | null;
            /** Derivative */
            derivative: boolean;
            format_check: components["schemas"]["FormatCheckOut"] | null;
            /** Height */
            height: number | null;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Number */
            number: number;
            /** Origin */
            origin: string;
            /** Overlay Coverage High */
            overlay_coverage_high: boolean;
            /** Overlays */
            overlays: components["schemas"]["OverlayOut"][];
            /** Parent Version Id */
            parent_version_id: string | null;
            /** Width */
            width: number | null;
        };
        /** ViewOut */
        ViewOut: {
            /** Expires In */
            expires_in: number;
            /** Url */
            url: string;
        };
        /**
         * VisualTreatment
         * @enum {string}
         */
        VisualTreatment: "studio" | "lifestyle" | "promotional";
        /**
         * WaitingPlanOut
         * @description A smaller plan that starts at the renewal. Until then the paid plan stays.
         */
        WaitingPlanOut: {
            /** Code */
            code: string;
            /** Name */
            name: string;
            /** Starts At */
            starts_at: string | null;
        };
        /**
         * Work
         * @description What the worker does. Several actions can mean the same work.
         * @enum {string}
         */
        Work: "new_visual" | "edit_visual" | "write_copy" | "crop" | "overlay" | "restore" | "edit_copy";
        /** WorkspaceResponse */
        WorkspaceResponse: {
            /**
             * Business Id
             * Format: uuid
             */
            business_id: string;
            /** Business Name */
            business_name: string;
            /** Capabilities */
            capabilities: string[];
            /** Last Event Id */
            last_event_id: number;
            /**
             * Role
             * @enum {string}
             */
            role: "owner" | "editor" | "viewer";
            /** Unread Notifications */
            unread_notifications: number;
            usage: components["schemas"]["UsageOut"];
            /**
             * User Id
             * Format: uuid
             */
            user_id: string;
        };
        /** PlanOut */
        adaura__api__routes__planning__PlanOut: {
            brief: components["schemas"]["BriefOut"];
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Created By */
            created_by: string | null;
            /** Fingerprint */
            fingerprint: string;
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Input Refs */
            input_refs: {
                [key: string]: unknown;
            };
            /** Source */
            source: string;
            /** Version */
            version: number;
        };
        /** PlanOut */
        adaura__api__routes__workspace__PlanOut: {
            /** Code */
            code: string | null;
            /** Name */
            name: string | null;
            /**
             * Source
             * @enum {string}
             */
            source: "test_override" | "subscription" | "none";
            /**
             * Write Mode
             * @enum {string}
             */
            write_mode: "full" | "read_only";
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    health: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Health"];
                };
            };
        };
    };
    readiness: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Readiness"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Readiness"];
                };
            };
        };
    };
    list_assets: {
        parameters: {
            query?: {
                status?: components["schemas"]["AssetStatus"] | null;
                kind?: components["schemas"]["AssetKind"] | null;
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssetsResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    create_upload_intent: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UploadIntentRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UploadIntentOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_asset: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                asset_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssetOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    complete_upload: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                asset_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CompleteOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    view_asset: {
        parameters: {
            query?: {
                rendition?: "preview" | "clean";
            };
            header?: never;
            path: {
                asset_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ViewOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    start_billing_checkout: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CheckoutIn"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CheckoutOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    preview_plan_change: {
        parameters: {
            query: {
                plan_code: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PlanChangeOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    change_plan: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PlanChangeIn"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PlanChangedOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_billing_plans: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CatalogOut"];
                };
            };
        };
    };
    open_billing_portal: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PortalOut"];
                };
            };
        };
    };
    get_quote: {
        parameters: {
            query: {
                operation: "model.generate" | "fitting.generate" | "creative.item_regenerate" | "creative.copy_regenerate" | "creative.item_edit";
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["QuoteOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_billing_rates: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RatesOut"];
                };
            };
        };
    };
    start_billing_top_up: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TopUpIn"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CheckoutOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_billing_usage: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BillingUsageOut"];
                };
            };
        };
    };
    get_brand: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BrandResponse"];
                };
            };
        };
    };
    save_brand: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SaveBrandRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BrandResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_references: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReferencesResponse"];
                };
            };
        };
    };
    save_references: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SaveReferencesRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReferencesResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    retry_reference: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                reference_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReferenceOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_business_settings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BusinessSettingsOut"];
                };
            };
        };
    };
    update_business_settings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["BusinessSettingsEdit"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["BusinessSettingsOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_campaigns: {
        parameters: {
            query?: {
                status?: components["schemas"]["CampaignStatus"] | null;
                cursor?: string | null;
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CampaignPage"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    create_campaign: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CampaignCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CampaignDetail"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_campaign_prefill: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PrefillOut"];
                };
            };
        };
    };
    get_campaign: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CampaignDetail"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_campaign: {
        parameters: {
            query: {
                expected_revision: number;
            };
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DeletedOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    update_campaign: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CampaignEdit"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CampaignDetail"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_content_history: {
        parameters: {
            query?: {
                cursor?: string | null;
                limit?: number;
            };
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ContentHistoryOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_creative_input: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CreativeInputOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    save_creative_input: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SaveCreativeInputRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CreativeInputOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    record_decision: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DecisionBody"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DecisionOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_campaign_deletion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DeletionOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_fittings: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FittingsOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    request_fitting: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RequestFittingRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RequestFittingOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    decide_fitting: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
                fitting_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FittingDecisionRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FittingOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_generations: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SetsOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    request_generation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["GenerationRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RequestGenerationOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    quote_generation: {
        parameters: {
            query?: {
                target_visuals?: number;
            };
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SetQuoteOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_generation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
                set_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SetDetailOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    crop_item: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
                set_id: string;
                item_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CropRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ActionOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    edit_item: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
                set_id: string;
                item_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EditRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ActionOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_item_history: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
                set_id: string;
                item_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemHistoryOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    instruct_item: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
                set_id: string;
                item_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["InstructRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ActionOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    add_item_overlay: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
                set_id: string;
                item_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["OverlayRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ActionOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    regenerate_item: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
                set_id: string;
                item_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RegenerateRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ActionOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    restore_item: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
                set_id: string;
                item_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RestoreRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ActionOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    retry_missing_generation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
                set_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RetryMissingRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RequestGenerationOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    select_campaign_model: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SelectModelRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FittingsOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_plans: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PlanList"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    start_plan: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PlanStart"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PlanAccepted"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_plan: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
                version: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["adaura__api__routes__planning__PlanOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    edit_plan: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
                version: number;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PlanEdit"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["adaura__api__routes__planning__PlanOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_reviews: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReviewListOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    review_again: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ReviewRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReviewQueuedOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    decide_recommendation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
                review_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RecommendationDecision"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RecommendationDecisionOut"];
                };
            };
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RecommendationDecisionOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_selection: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SelectionOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    put_selection: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                campaign_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SelectionRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SelectionChangedOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_email_preferences: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EmailPreferencesOut"];
                };
            };
        };
    };
    save_email_preferences: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EmailPreferencesChange"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EmailPreferencesOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    unsubscribe: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UnsubscribeRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UnsubscribeResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_events: {
        parameters: {
            query?: {
                after?: string | null;
            };
            header?: {
                "Last-Event-ID"?: string | null;
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "text/event-stream": unknown;
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_invitations: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["InvitationsResponse"];
                };
            };
        };
    };
    create_invitation: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["InviteRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["InvitationResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    revoke_invitation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                invitation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["InvitationResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_job: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                job_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["JobResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_me: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MeResponse"];
                };
            };
        };
    };
    list_members: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MembersResponse"];
                };
            };
        };
    };
    remove_member: {
        parameters: {
            query: {
                expected_revision: number;
            };
            header?: never;
            path: {
                membership_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MembershipResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    change_member_role: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                membership_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RoleChangeRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MembershipResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_models: {
        parameters: {
            query?: {
                include_archived?: boolean;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ModelsResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_model_consent: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConsentOut"];
                };
            };
        };
    };
    generate_model: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["GenerateModelRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GenerateModelOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    upload_model: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UploadModelRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ModelOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_model: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                model_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ModelOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    archive_model: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                model_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ArchiveModelRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ModelOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_notifications: {
        parameters: {
            query?: {
                unread_only?: boolean;
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotificationsResponse"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    mark_notification_read: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                notification_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["NotificationChange"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotificationOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_occasions: {
        parameters: {
            query?: {
                from?: string | null;
                to?: string | null;
                region?: components["schemas"]["Region"] | null;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OccasionPage"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    create_occasion: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["OccasionCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OccurrenceOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    delete_occasion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                occasion_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    set_occasion_override: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                occasion_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["OverrideIn"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OverrideOut"];
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    clear_occasion_override: {
        parameters: {
            query: {
                occurrence: string;
            };
            header?: never;
            path: {
                occasion_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    receive_clerk_webhook: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    receive_paddle_webhook: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    receive_resend_webhook: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    get_workspace: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceResponse"];
                };
            };
        };
    };
}
