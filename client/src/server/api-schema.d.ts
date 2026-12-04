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
    "/v1/brand": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Brand */
        get: operations["get_brand_v1_brand_get"];
        /** Save Brand */
        put: operations["save_brand_v1_brand_put"];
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
        get: operations["get_me_v1_me_get"];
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
        get: operations["list_members_v1_members_get"];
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
        delete?: never;
        options?: never;
        head?: never;
        /** Change Member Role */
        patch: operations["change_member_role_v1_members__membership_id__patch"];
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
        post: operations["receive_clerk_webhook_v1_webhooks_clerk_post"];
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
        /**
         * CopyLanguage
         * @enum {string}
         */
        CopyLanguage: "english" | "urdu" | "roman_urdu";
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
        /**
         * SetupState
         * @enum {string}
         */
        SetupState: "not_started" | "deferred" | "complete";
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
        /**
         * VisualTreatment
         * @enum {string}
         */
        VisualTreatment: "studio" | "lifestyle" | "promotional";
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
    get_brand_v1_brand_get: {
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
    save_brand_v1_brand_put: {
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
    get_me_v1_me_get: {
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
    list_members_v1_members_get: {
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
    change_member_role_v1_members__membership_id__patch: {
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
    receive_clerk_webhook_v1_webhooks_clerk_post: {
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
}
