-- P1b credits, slots and entitlement (FR-131 to FR-138 foundations, D5, D23).
--
-- Runtime roles can no longer write the ledger, reservations or usage counters directly. Every
-- change goes through the functions below, which take the business from the transaction-local
-- tenant context, lock that business's quota_usage row (so concurrent requests for the last
-- credit or slot serialize) and keep one effect per logical operation key.
--
-- Errors (SQLSTATE):
--   AD001 insufficient credits     AD002 operation has no active rate (disabled, D5)
--   AD003 business is read-only    AD004 no slot or account capacity left
--   AD005 no tenant context

revoke insert on adaura.credit_ledger from adaura_api, adaura_worker;
revoke insert, update on adaura.credit_reservations from adaura_api, adaura_worker;
revoke update on adaura.quota_usage from adaura_api, adaura_worker;

-- Test entitlement (D5): an operator gives a business a catalog plan for a period without a
-- Paddle subscription. Runtime roles can read it but never write it.
create table adaura.entitlement_overrides (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    plan_id uuid not null references adaura.plan_catalog (id),
    reason text not null check (reason <> ''),
    starts_at timestamptz not null default now(),
    ends_at timestamptz not null,
    created_at timestamptz not null default now(),
    unique (business_id, id),
    check (ends_at > starts_at)
);
create index entitlement_overrides_active on adaura.entitlement_overrides (business_id, ends_at);
alter table adaura.entitlement_overrides enable row level security;
grant select on adaura.entitlement_overrides to adaura_api, adaura_worker;
create policy override_in_context on adaura.entitlement_overrides for select
    to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()));

create function adaura.require_business() returns uuid
language plpgsql stable set search_path = ''
as $$
declare
    business uuid := adaura.current_business_id();
begin
    if business is null then
        raise exception 'No business in the transaction context.' using errcode = 'AD005';
    end if;
    return business;
end
$$;

-- What the business may use now: a running test override wins, then the open subscription.
-- A confirmed renewal failure or a past-due subscription makes the business read-only (FR-138).
create function adaura.current_entitlement()
returns table (
    plan_code text, plan_name text, campaign_slots integer, connected_accounts integer,
    write_mode text, source text
)
language sql stable security definer set search_path = ''
as $$
    with business as (select adaura.require_business() as id),
    override as (
        select p.code, p.name, p.campaign_slots, p.connected_accounts
        from adaura.entitlement_overrides o
        join adaura.plan_catalog p on p.id = o.plan_id
        join business b on b.id = o.business_id
        where now() >= o.starts_at and now() < o.ends_at
        order by o.ends_at desc
        limit 1
    ),
    subscription as (
        select p.code, p.name, p.campaign_slots, p.connected_accounts,
               (s.renewal_failed_at is not null or s.status = 'past_due') as read_only
        from adaura.subscriptions s
        join adaura.plan_catalog p on p.id = s.plan_id
        join business b on b.id = s.business_id
        where s.status <> 'canceled'
        limit 1
    )
    select code, name, campaign_slots, connected_accounts, 'full', 'test_override' from override
    union all
    select code, name, campaign_slots, connected_accounts,
           case when read_only then 'read_only' else 'full' end, 'subscription'
    from subscription where not exists (select 1 from override)
    union all
    select null, null, 0, 0, 'full', 'none'
    where not exists (select 1 from override) and not exists (select 1 from subscription)
$$;

create function adaura.require_writable() returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
    if exists (select 1 from adaura.current_entitlement() where write_mode = 'read_only') then
        raise exception 'The business is read-only until billing is recovered.' using errcode = 'AD003';
    end if;
end
$$;

-- Reserve quoted credits for one operation: monthly first, then top-up. Idempotent per key:
-- a repeated call returns the existing reservation. Returns null when the operation is free.
create function adaura.reserve_credits(
    p_operation_key text, p_operation text, p_job_id uuid default null, p_actor uuid default null
) returns adaura.credit_reservations
language plpgsql security definer set search_path = ''
as $$
declare
    business uuid := adaura.require_business();
    existing adaura.credit_reservations;
    rate adaura.operation_rates;
    period_id uuid;
    monthly_free bigint;
    top_up_free bigint;
    monthly_part integer;
    top_up_part integer;
    created adaura.credit_reservations;
begin
    perform 1 from adaura.quota_usage where business_id = business for update;
    select * into existing from adaura.credit_reservations
    where business_id = business and operation_key = p_operation_key;
    if found then
        return existing;
    end if;
    select * into rate from adaura.operation_rates
    where operation = p_operation and effective_from <= now()
      and (retired_at is null or retired_at > now())
    order by version desc limit 1;
    if not found then
        raise exception 'Operation % has no active rate.', p_operation using errcode = 'AD002';
    end if;
    if rate.credits = 0 then
        return null;
    end if;
    perform adaura.require_writable();
    select p.id into period_id from adaura.billing_periods p
    where p.business_id = business order by p.period_start desc limit 1;
    select coalesce(sum(amount), 0) into monthly_free from adaura.credit_ledger
    where business_id = business and bucket = 'monthly' and billing_period_id = period_id;
    select coalesce(sum(amount), 0) into top_up_free from adaura.credit_ledger
    where business_id = business and bucket = 'top_up';
    monthly_part := least(greatest(monthly_free, 0), rate.credits)::integer;
    top_up_part := rate.credits - monthly_part;
    if top_up_part > top_up_free then
        raise exception 'Not enough credits for %.', p_operation using errcode = 'AD001';
    end if;
    insert into adaura.credit_reservations
        (business_id, operation_key, rate_id, quoted_credits, monthly_held, top_up_held,
         billing_period_id, job_id, created_by)
    values (business, p_operation_key, rate.id, rate.credits, monthly_part, top_up_part,
            case when monthly_part > 0 then period_id end, p_job_id, p_actor)
    returning * into created;
    if monthly_part > 0 then
        insert into adaura.credit_ledger
            (business_id, bucket, entry_type, amount, billing_period_id, reservation_id, source_key)
        values (business, 'monthly', 'hold', -monthly_part, period_id, created.id, p_operation_key);
    end if;
    if top_up_part > 0 then
        insert into adaura.credit_ledger
            (business_id, bucket, entry_type, amount, reservation_id, source_key)
        values (business, 'top_up', 'hold', -top_up_part, created.id, p_operation_key);
    end if;
    return created;
end
$$;

-- Settle a reservation once: release every hold to its original bucket (keeping a monthly
-- hold's period, and so its expiry), then debit the delivered charge, monthly first. A charge
-- of zero is a full release. Repeated calls return the settled row unchanged.
create function adaura.settle_credits(p_reservation_id uuid, p_charge integer)
returns adaura.credit_reservations
language plpgsql security definer set search_path = ''
as $$
declare
    business uuid := adaura.require_business();
    r adaura.credit_reservations;
    monthly_charge integer;
    top_up_charge integer;
begin
    select * into r from adaura.credit_reservations
    where business_id = business and id = p_reservation_id for update;
    if not found then
        raise exception 'Unknown reservation.' using errcode = 'no_data_found';
    end if;
    if r.status <> 'held' then
        return r;
    end if;
    if p_charge < 0 or p_charge > r.quoted_credits then
        raise exception 'Charge must be between 0 and the quoted credits.'
            using errcode = 'invalid_parameter_value';
    end if;
    monthly_charge := least(p_charge, r.monthly_held);
    top_up_charge := p_charge - monthly_charge;
    if r.monthly_held > 0 then
        insert into adaura.credit_ledger
            (business_id, bucket, entry_type, amount, billing_period_id, reservation_id, source_key)
        values (business, 'monthly', 'release', r.monthly_held, r.billing_period_id, r.id,
                r.operation_key);
    end if;
    if r.top_up_held > 0 then
        insert into adaura.credit_ledger
            (business_id, bucket, entry_type, amount, reservation_id, source_key)
        values (business, 'top_up', 'release', r.top_up_held, r.id, r.operation_key);
    end if;
    if monthly_charge > 0 then
        insert into adaura.credit_ledger
            (business_id, bucket, entry_type, amount, billing_period_id, reservation_id, source_key)
        values (business, 'monthly', 'debit', -monthly_charge, r.billing_period_id, r.id,
                r.operation_key);
    end if;
    if top_up_charge > 0 then
        insert into adaura.credit_ledger
            (business_id, bucket, entry_type, amount, reservation_id, source_key)
        values (business, 'top_up', 'debit', -top_up_charge, r.id, r.operation_key);
    end if;
    update adaura.credit_reservations
    set status = case
            when p_charge = 0 then 'released'::adaura.reservation_status
            when p_charge = r.quoted_credits then 'settled'::adaura.reservation_status
            else 'partially_settled'::adaura.reservation_status
        end,
        settled_at = now()
    where id = r.id
    returning * into r;
    return r;
end
$$;

-- Take or give back one campaign slot or connected-account slot under the usage lock.
create function adaura.allocate_slot(p_kind text) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
    business uuid := adaura.require_business();
    usage adaura.quota_usage;
    allowed integer;
begin
    if p_kind not in ('campaign', 'account') then
        raise exception 'Unknown slot kind %.', p_kind using errcode = 'invalid_parameter_value';
    end if;
    perform adaura.require_writable();
    select * into usage from adaura.quota_usage where business_id = business for update;
    select case when p_kind = 'campaign' then campaign_slots else connected_accounts end
    into allowed from adaura.current_entitlement();
    if p_kind = 'campaign' then
        if usage.campaign_slots_used >= coalesce(allowed, 0) then
            raise exception 'No campaign slot is free.' using errcode = 'AD004';
        end if;
        update adaura.quota_usage set campaign_slots_used = campaign_slots_used + 1
        where business_id = business returning campaign_slots_used into allowed;
    else
        if usage.connected_accounts_used >= coalesce(allowed, 0) then
            raise exception 'No connected-account slot is free.' using errcode = 'AD004';
        end if;
        update adaura.quota_usage set connected_accounts_used = connected_accounts_used + 1
        where business_id = business returning connected_accounts_used into allowed;
    end if;
    return allowed;
end
$$;

create function adaura.release_slot(p_kind text) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
    business uuid := adaura.require_business();
    used integer;
begin
    if p_kind = 'campaign' then
        update adaura.quota_usage set campaign_slots_used = greatest(campaign_slots_used - 1, 0)
        where business_id = business returning campaign_slots_used into used;
    elsif p_kind = 'account' then
        update adaura.quota_usage
        set connected_accounts_used = greatest(connected_accounts_used - 1, 0)
        where business_id = business returning connected_accounts_used into used;
    else
        raise exception 'Unknown slot kind %.', p_kind using errcode = 'invalid_parameter_value';
    end if;
    return used;
end
$$;

-- Operator only (no runtime grant): give a business a sandbox plan and top-up credits for a
-- number of days. The grant is keyed on the override, so running it twice grants once.
create function adaura.grant_test_entitlement(
    p_business_id uuid, p_plan_code text, p_credits integer, p_days integer, p_reason text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
    plan_ uuid;
    override_ uuid;
begin
    select id into plan_ from adaura.plan_catalog
    where code = p_plan_code and kind = 'subscription' and active
    order by version desc limit 1;
    if not found then
        raise exception 'Unknown plan %.', p_plan_code using errcode = 'no_data_found';
    end if;
    insert into adaura.entitlement_overrides (business_id, plan_id, reason, ends_at)
    values (p_business_id, plan_, p_reason, now() + make_interval(days => p_days))
    returning id into override_;
    if p_credits > 0 then
        insert into adaura.credit_ledger (business_id, bucket, entry_type, amount, source_key, note)
        values (p_business_id, 'top_up', 'grant', p_credits, 'test-entitlement:' || override_,
                'Test entitlement: ' || p_reason);
    end if;
    return override_;
end
$$;

-- Sandbox catalog v1 (D23). Clearly labeled test values; replace by inserting version 2 and
-- retiring version 1, never by editing rows in place.
insert into adaura.plan_catalog
    (code, version, kind, name, paddle_price_id, monthly_credits, top_up_credits,
     campaign_slots, connected_accounts, tier_rank)
values
    ('sandbox_starter', 1, 'subscription', 'SANDBOX TEST - Starter', 'pri_sandbox_starter_v1',
     100, 0, 3, 1, 1),
    ('sandbox_growth', 1, 'subscription', 'SANDBOX TEST - Growth', 'pri_sandbox_growth_v1',
     400, 0, 10, 3, 2),
    ('sandbox_top_up_50', 1, 'top_up', 'SANDBOX TEST - 50 credits', 'pri_sandbox_top_up_50_v1',
     0, 50, null, null, null);

insert into adaura.operation_rates (operation, version, credits)
values
    ('plan.generate', 1, 1),
    ('model.generate', 1, 4),
    ('fitting.generate', 1, 4),
    ('creative.set', 1, 6),
    ('creative.item_regenerate', 1, 2),
    ('replacement.generate', 1, 3);

revoke execute on all functions in schema adaura from public;
grant execute on function
    adaura.require_business(),
    adaura.current_entitlement(),
    adaura.require_writable(),
    adaura.reserve_credits(text, text, uuid, uuid),
    adaura.settle_credits(uuid, integer),
    adaura.allocate_slot(text),
    adaura.release_slot(text)
    to adaura_api, adaura_worker;
