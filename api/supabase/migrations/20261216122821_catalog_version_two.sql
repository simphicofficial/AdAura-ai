-- Sandbox catalog version 2 (D52): the real Paddle sandbox price IDs, created on
-- 16 December 2026 with custom_data {adaura_code, catalog_version: "2"}. Prices are
-- placeholders until the owner's cost calculation; a change is a new version, never an edit.
-- Version 1 stays for history (subscriptions and periods may point at it) but leaves the
-- active catalog, so checkout and the plan list offer only version 2. Plan codes are kept,
-- so test overrides (grant_test_entitlement) and the client keep working.

update adaura.plan_catalog set active = false where version = 1 and active;

insert into adaura.plan_catalog
    (code, version, kind, name, paddle_price_id, monthly_credits, top_up_credits,
     campaign_slots, connected_accounts, tier_rank, price_minor, currency)
values
    ('sandbox_starter', 2, 'subscription', 'SANDBOX TEST - Starter', 'pri_01m9zd4x7ayj51x6hjthwfhdh4',
     100, 0, 3, 1, 1, 1900, 'USD'),
    ('sandbox_growth', 2, 'subscription', 'SANDBOX TEST - Growth', 'pri_01m9zd50a623vd5zv54gh92ncs',
     400, 0, 10, 3, 2, 4900, 'USD'),
    ('sandbox_top_up_50', 2, 'top_up', 'SANDBOX TEST - 50 credits', 'pri_01m9zd51pvymbv6s5jg31k0hs3',
     0, 50, null, null, null, 1000, 'USD');
