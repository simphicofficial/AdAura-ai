-- P1 entitlement foundation (FR-128 to FR-138): versioned Paddle sandbox catalog, operation
-- rates, subscriptions, paid billing periods, credit reservations, an append-only credit
-- ledger and per-business quota usage. The M10 module in api/adaura/domain/billing owns them.
--
-- Credit accounting: available = sum(amount) per bucket.
--   grant   +n  monthly (keyed on the paid billing period) or top_up (keyed on the transaction)
--   hold    -n  quoted work reserved, monthly first, then top_up
--   release +n  unused hold returned to its original bucket
--   debit   -n  paired with a release of the same amount when the output is durably usable
--   expiry  -n  monthly allocation replaced by the next paid period
-- Domain code locks the business's quota_usage row before reserving, so concurrent requests
-- for the last credit or slot serialize.

create type adaura.catalog_kind as enum ('subscription', 'top_up');
create type adaura.credit_bucket as enum ('monthly', 'top_up');
create type adaura.ledger_entry_type as enum ('grant', 'hold', 'release', 'debit', 'expiry', 'correction');
create type adaura.subscription_status as enum ('trialing', 'active', 'past_due', 'paused', 'canceled');
create type adaura.reservation_status as enum ('held', 'settled', 'partially_settled', 'released');

-- Global, versioned sandbox catalog. Live Paddle processing is outside the release.
create table adaura.plan_catalog (
    id uuid primary key default gen_random_uuid(),
    code text not null check (code <> ''),
    version integer not null check (version > 0),
    kind adaura.catalog_kind not null,
    name text not null check (name <> ''),
    paddle_environment text not null default 'sandbox' check (paddle_environment = 'sandbox'),
    paddle_price_id text not null unique check (paddle_price_id <> ''),
    monthly_credits integer not null default 0 check (monthly_credits >= 0),
    top_up_credits integer not null default 0 check (top_up_credits >= 0),
    campaign_slots integer check (campaign_slots >= 0),
    connected_accounts integer check (connected_accounts >= 0),
    tier_rank integer,
    active boolean not null default true,
    created_at timestamptz not null default now(),
    unique (code, version),
    check (
        (kind = 'subscription' and top_up_credits = 0 and campaign_slots is not null
            and connected_accounts is not null and tier_rank is not null)
        or (kind = 'top_up' and top_up_credits > 0 and monthly_credits = 0
            and campaign_slots is null and connected_accounts is null and tier_rank is null)
    )
);
create unique index plan_catalog_active_tier on adaura.plan_catalog (tier_rank)
    where kind = 'subscription' and active;

-- Credits per billable operation. A reservation keeps the version it was quoted with.
create table adaura.operation_rates (
    id uuid primary key default gen_random_uuid(),
    operation text not null check (operation <> ''),
    version integer not null check (version > 0),
    credits integer not null check (credits >= 0),
    effective_from timestamptz not null default now(),
    retired_at timestamptz,
    unique (operation, version),
    check (retired_at is null or retired_at > effective_from)
);

create table adaura.subscriptions (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    paddle_subscription_id text not null unique check (paddle_subscription_id <> ''),
    paddle_customer_id text not null check (paddle_customer_id <> ''),
    plan_id uuid not null references adaura.plan_catalog (id),
    status adaura.subscription_status not null,
    current_period_start timestamptz,
    current_period_end timestamptz,
    -- A confirmed renewal failure puts the business in read-only mode (FR-138).
    renewal_failed_at timestamptz,
    provider_updated_at timestamptz not null,
    revision bigint not null default 1,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (business_id, id),
    check (current_period_end is null or current_period_end > current_period_start)
);
create unique index subscriptions_one_open on adaura.subscriptions (business_id)
    where status <> 'canceled';

-- One monthly grant per paid billing period.
create table adaura.billing_periods (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    subscription_id uuid not null,
    plan_id uuid not null references adaura.plan_catalog (id),
    paddle_transaction_id text not null unique check (paddle_transaction_id <> ''),
    period_start timestamptz not null,
    period_end timestamptz not null,
    monthly_credits integer not null check (monthly_credits >= 0),
    created_at timestamptz not null default now(),
    unique (subscription_id, period_start),
    unique (business_id, id),
    check (period_end > period_start),
    foreign key (business_id, subscription_id) references adaura.subscriptions (business_id, id)
);
create index billing_periods_latest on adaura.billing_periods (business_id, period_start desc);

create table adaura.credit_reservations (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    operation_key text not null check (operation_key <> ''),
    rate_id uuid not null references adaura.operation_rates (id),
    quoted_credits integer not null check (quoted_credits > 0),
    monthly_held integer not null default 0 check (monthly_held >= 0),
    top_up_held integer not null default 0 check (top_up_held >= 0),
    billing_period_id uuid,
    status adaura.reservation_status not null default 'held',
    job_id uuid,
    created_by uuid,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    settled_at timestamptz,
    unique (business_id, operation_key),
    unique (business_id, id),
    check (monthly_held + top_up_held = quoted_credits),
    check (monthly_held = 0 or billing_period_id is not null),
    foreign key (business_id, billing_period_id) references adaura.billing_periods (business_id, id),
    foreign key (business_id, job_id) references adaura.jobs (business_id, id),
    foreign key (business_id, created_by) references adaura.memberships (business_id, user_id)
);

create table adaura.credit_ledger (
    id bigint generated always as identity primary key,
    business_id uuid not null references adaura.businesses (id),
    bucket adaura.credit_bucket not null,
    entry_type adaura.ledger_entry_type not null,
    amount integer not null check (amount <> 0),
    billing_period_id uuid,
    reservation_id uuid,
    -- The logical event: a paid transaction, a billing period or an operation key.
    source_key text not null check (source_key <> ''),
    note text,
    created_at timestamptz not null default now(),
    unique (business_id, bucket, entry_type, source_key),
    check ((bucket = 'monthly') = (billing_period_id is not null)),
    check (entry_type not in ('hold', 'release', 'debit') or reservation_id is not null),
    check (
        case entry_type
            when 'grant' then amount > 0
            when 'release' then amount > 0
            when 'hold' then amount < 0
            when 'debit' then amount < 0
            when 'expiry' then amount < 0
            else true
        end
    ),
    foreign key (business_id, billing_period_id) references adaura.billing_periods (business_id, id),
    foreign key (business_id, reservation_id) references adaura.credit_reservations (business_id, id)
);
create index credit_ledger_business on adaura.credit_ledger (business_id, bucket);

-- Serialization point for slot and credit checks.
create table adaura.quota_usage (
    business_id uuid primary key references adaura.businesses (id),
    campaign_slots_used integer not null default 0 check (campaign_slots_used >= 0),
    connected_accounts_used integer not null default 0 check (connected_accounts_used >= 0),
    revision bigint not null default 1,
    updated_at timestamptz not null default now()
);

create trigger subscriptions_revision before update on adaura.subscriptions
    for each row execute function adaura.bump_revision();
create trigger credit_reservations_touch before update on adaura.credit_reservations
    for each row execute function adaura.touch_updated_at();
create trigger quota_usage_revision before update on adaura.quota_usage
    for each row execute function adaura.bump_revision();

create function adaura.open_quota_usage() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    insert into adaura.quota_usage (business_id) values (new.id)
    on conflict (business_id) do nothing;
    return null;
end
$$;

create trigger businesses_quota_usage after insert on adaura.businesses
    for each row execute function adaura.open_quota_usage();

insert into adaura.quota_usage (business_id)
select id from adaura.businesses
on conflict (business_id) do nothing;

-- Monthly credits come from the latest paid period only; earlier periods have expired.
-- security_invoker applies the caller's row-level security to the underlying tables.
create view adaura.credit_balances with (security_invoker = true) as
select
    b.id as business_id,
    coalesce((
        select sum(l.amount)
        from adaura.credit_ledger l
        where l.business_id = b.id
          and l.bucket = 'monthly'
          and l.billing_period_id = (
              select p.id from adaura.billing_periods p
              where p.business_id = b.id
              order by p.period_start desc
              limit 1
          )
    ), 0)::bigint as monthly_available,
    coalesce((
        select sum(l.amount)
        from adaura.credit_ledger l
        where l.business_id = b.id and l.bucket = 'top_up'
    ), 0)::bigint as top_up_available
from adaura.businesses b;

alter table adaura.plan_catalog enable row level security;
alter table adaura.operation_rates enable row level security;
alter table adaura.subscriptions enable row level security;
alter table adaura.billing_periods enable row level security;
alter table adaura.credit_reservations enable row level security;
alter table adaura.credit_ledger enable row level security;
alter table adaura.quota_usage enable row level security;

-- Catalog and rates are global and read-only at runtime. Migrations and seeds write them.
grant select on adaura.plan_catalog, adaura.operation_rates to adaura_api, adaura_worker;
create policy catalog_readable on adaura.plan_catalog for select to adaura_api, adaura_worker
    using (true);
create policy rates_readable on adaura.operation_rates for select to adaura_api, adaura_worker
    using (true);

-- Subscriptions and periods change only from verified Paddle events processed by workers.
grant select on adaura.subscriptions, adaura.billing_periods to adaura_api;
grant select, insert, update on adaura.subscriptions to adaura_worker;
grant select, insert on adaura.billing_periods to adaura_worker;
create policy subscription_in_context on adaura.subscriptions to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));
create policy billing_period_in_context on adaura.billing_periods to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select, insert, update on adaura.credit_reservations to adaura_api, adaura_worker;
create policy reservation_in_context on adaura.credit_reservations to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

-- Ledger: append-only. No update or delete grant exists for runtime roles.
grant select, insert on adaura.credit_ledger to adaura_api, adaura_worker;
create policy ledger_in_context on adaura.credit_ledger to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select, update on adaura.quota_usage to adaura_api, adaura_worker;
create policy quota_in_context on adaura.quota_usage to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select on adaura.credit_balances to adaura_api, adaura_worker;
