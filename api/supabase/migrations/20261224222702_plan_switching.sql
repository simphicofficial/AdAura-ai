-- Switching plans inside AdAura (FR-139; D52 amendment, owner decision of 25 December 2026).
--
-- 1. An upgrade adds the share of the month that is left. Paddle charges the price difference
--    for the rest of the month, so the extra credits follow the same share. This replaces the
--    22 December rule, which granted the whole difference on any day of the month.
-- 2. A downgrade waits for the renewal. Paddle cannot schedule a plan change: the subscription
--    moves to the smaller price at once, unbilled, so the renewal is charged correctly. AdAura
--    keeps the plan the month was paid for until that month ends.
--
-- billing_periods.plan_id is the plan the month is paid at: an upgrade moves it, a downgrade
-- does not. billing_periods.monthly_credits stays what the renewal itself granted.

-- The plan a business may use: the one its running month is paid at while that is bigger than
-- the subscription's plan (a waiting downgrade), otherwise the subscription's plan.
create function adaura.effective_plan(p_subscription uuid) returns uuid
language sql stable set search_path = ''
as $$
    select coalesce((
        select paid.id
        from (select plan_id, period_end from adaura.billing_periods
              where subscription_id = s.id order by period_start desc limit 1) latest
        join adaura.plan_catalog paid on paid.id = latest.plan_id
        where now() < latest.period_end and paid.tier_rank > plan.tier_rank
    ), plan.id)
    from adaura.subscriptions s
    join adaura.plan_catalog plan on plan.id = s.plan_id
    where s.id = p_subscription
$$;

-- The upgrade formula, for the preview and for the grant:
-- (new monthly credits - old) x time left / length of the month, to the nearest credit.
create function adaura.upgrade_credits(
    p_from uuid, p_to uuid, p_start timestamptz, p_end timestamptz, p_at timestamptz
) returns integer
language sql stable set search_path = ''
as $$
    select greatest(0, round(
        (bigger.monthly_credits - smaller.monthly_credits)
        * least(1, greatest(0, extract(epoch from p_end - p_at) / extract(epoch from p_end - p_start)))
    ))::integer
    from adaura.plan_catalog smaller, adaura.plan_catalog bigger
    where smaller.id = p_from and bigger.id = p_to
$$;

-- As in 20261215190553_billing_sync, with the effective plan's limits.
create or replace function adaura.current_entitlement()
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
               (s.renewal_failed_at is not null or s.status in ('past_due', 'paused'))
                   as read_only
        from adaura.subscriptions s
        join adaura.plan_catalog p on p.id = adaura.effective_plan(s.id)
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

-- monthly_granted: every monthly credit this month was given, so "used" is measured against
-- what the business got (250 after a mid-month upgrade), not against the plan's full allowance.
create or replace view adaura.credit_balances with (security_invoker = true) as
select
    b.id as business_id,
    coalesce((
        select sum(l.amount)
        from adaura.credit_ledger l
        where l.business_id = b.id
          and l.bucket = 'monthly'
          and l.billing_period_id = adaura.spendable_period(b.id)
    ), 0)::bigint as monthly_available,
    coalesce((
        select sum(l.amount)
        from adaura.credit_ledger l
        where l.business_id = b.id and l.bucket = 'top_up'
    ), 0)::bigint as top_up_available,
    coalesce((
        select sum(l.amount)
        from adaura.credit_ledger l
        where l.business_id = b.id
          and l.bucket = 'monthly' and l.entry_type = 'grant'
          and l.billing_period_id = adaura.spendable_period(b.id)
    ), 0)::bigint as monthly_granted
from adaura.businesses b;

-- As in 20261221202558_billing_hardening, except for what an upgrade grants.
create or replace function adaura.apply_subscription_snapshot(
    p_subscription text, p_customer text, p_price text, p_status adaura.subscription_status,
    p_period_start timestamptz, p_period_end timestamptz, p_next_billed_at timestamptz,
    p_scheduled_change text, p_scheduled_change_at timestamptz, p_updated_at timestamptz
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
    business uuid := adaura.require_business();
    plan_ adaura.plan_catalog;
    current_ adaura.subscriptions;
    latest adaura.billing_periods;
    paid_plan adaura.plan_catalog;
    extra integer;
    period_ record;
begin
    select * into plan_ from adaura.plan_catalog where paddle_price_id = p_price
        and kind = 'subscription';
    if not found then
        raise exception 'Unknown subscription price %.', p_price using errcode = 'no_data_found';
    end if;
    perform 1 from adaura.quota_usage where business_id = business for update;
    select * into current_ from adaura.subscriptions
    where paddle_subscription_id = p_subscription for update;
    if found and current_.business_id <> business then
        raise exception 'Subscription % belongs to another business.', p_subscription
            using errcode = 'insufficient_privilege';
    end if;
    if found and current_.provider_updated_at >= p_updated_at then
        return 'stale';
    end if;
    if not found then
        if p_status <> 'canceled' and exists (
            select 1 from adaura.subscriptions
            where business_id = business and status <> 'canceled'
        ) then
            return 'conflict';
        end if;
        insert into adaura.subscriptions
            (business_id, paddle_subscription_id, paddle_customer_id, plan_id, status,
             current_period_start, current_period_end, renewal_failed_at, provider_updated_at,
             scheduled_change, scheduled_change_at, next_billed_at)
        values (business, p_subscription, p_customer, plan_.id, p_status, p_period_start,
                p_period_end, case when p_status = 'past_due' then now() end, p_updated_at,
                p_scheduled_change, p_scheduled_change_at, p_next_billed_at);
        return 'applied';
    end if;

    select * into paid_plan from adaura.plan_catalog where id = adaura.effective_plan(current_.id);
    update adaura.subscriptions set
        paddle_customer_id = p_customer,
        plan_id = plan_.id,
        status = p_status,
        current_period_start = p_period_start,
        current_period_end = p_period_end,
        renewal_failed_at = case
            when p_status = 'past_due' then coalesce(current_.renewal_failed_at, now())
            when p_status = 'active' then null
            else current_.renewal_failed_at end,
        provider_updated_at = p_updated_at,
        scheduled_change = p_scheduled_change,
        scheduled_change_at = p_scheduled_change_at,
        next_billed_at = p_next_billed_at,
        updated_at = now()
    where id = current_.id;

    if p_status = 'canceled' then
        -- The plan has ended: what is left of its monthly credits expires.
        for period_ in
            select p.id, coalesce(sum(l.amount), 0) as left_over
            from adaura.billing_periods p
            left join adaura.credit_ledger l
                on l.business_id = business and l.bucket = 'monthly'
               and l.billing_period_id = p.id
            where p.subscription_id = current_.id
            group by p.id
        loop
            if period_.left_over > 0 then
                insert into adaura.credit_ledger
                    (business_id, bucket, entry_type, amount, billing_period_id, source_key, note)
                values (business, 'monthly', 'expiry', -period_.left_over, period_.id,
                        'expiry:' || period_.id || ':canceled', 'The plan ended')
                on conflict (business_id, bucket, entry_type, source_key) do nothing;
            end if;
        end loop;
        return 'applied';
    end if;

    -- A bigger plan than the month was paid for: Paddle charged the share of the month that was
    -- left, so grant the same share of the extra credits, and the month is now paid at this plan.
    select * into latest from adaura.billing_periods
    where subscription_id = current_.id
    order by period_start desc limit 1;
    if found and now() < latest.period_end and plan_.tier_rank > paid_plan.tier_rank then
        extra := adaura.upgrade_credits(
            paid_plan.id, plan_.id, coalesce(p_period_start, latest.period_start),
            coalesce(p_period_end, latest.period_end), p_updated_at);
        update adaura.billing_periods set plan_id = plan_.id where id = latest.id;
        if extra > 0 then
            insert into adaura.credit_ledger
                (business_id, bucket, entry_type, amount, billing_period_id, source_key, note)
            values (business, 'monthly', 'grant', extra, latest.id,
                    'upgrade:' || latest.id || ':' || plan_.id, 'Upgrade to ' || plan_.name)
            on conflict (business_id, bucket, entry_type, source_key) do nothing;
        end if;
    end if;
    return 'applied';
end
$$;

revoke execute on function adaura.effective_plan(uuid) from public;
revoke execute on function adaura.upgrade_credits(uuid, uuid, timestamptz, timestamptz, timestamptz)
    from public;
grant execute on function adaura.effective_plan(uuid) to adaura_api, adaura_worker;
grant execute on function adaura.upgrade_credits(uuid, uuid, timestamptz, timestamptz, timestamptz)
    to adaura_api, adaura_worker;
