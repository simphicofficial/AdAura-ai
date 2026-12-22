-- Billing hardening (D52 amendment, owner decisions of 22 December 2026).
--
-- 1. Upgrade credits once per period. Moving to a plan with more monthly credits during a paid
--    period tops the period up to that plan's allowance: the plan's credits minus every grant
--    the period already has. Growth -> Starter -> Growth therefore adds nothing, where the old
--    rule (new minus old plan) added the difference again on every move up.
-- 2. Monthly credits end with the plan. When Paddle reports a subscription as canceled, the
--    unused monthly credits of its periods expire. The balance and reserve_credits count the
--    latest period only while its subscription is open, so a hold released after the
--    cancellation cannot bring credits back. Top-ups never expire.
--
-- Only the bodies change: signatures, grants and the view's columns stay the same.

-- The period whose monthly credits can be spent: the latest one, while its subscription is
-- not canceled. One definition for the balance view and reserve_credits.
create function adaura.spendable_period(p_business uuid) returns uuid
language sql stable set search_path = ''
as $$
    select p.id
    from (select id, subscription_id from adaura.billing_periods
          where business_id = p_business order by period_start desc limit 1) p
    join adaura.subscriptions s on s.id = p.subscription_id
    where s.status <> 'canceled'
$$;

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
    ), 0)::bigint as top_up_available
from adaura.businesses b;

create or replace function adaura.reserve_credits(
    p_operation_key text, p_operation text, p_job_id uuid default null, p_actor uuid default null
) returns adaura.credit_reservations
language plpgsql security definer set search_path = ''
as $$
declare
    business uuid := adaura.require_business();
    existing adaura.credit_reservations;
    rate adaura.operation_rates;
    period_id uuid;
    monthly_free bigint := 0;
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
    period_id := adaura.spendable_period(business);
    if period_id is not null then
        select coalesce(sum(amount), 0) into monthly_free from adaura.credit_ledger
        where business_id = business and bucket = 'monthly' and billing_period_id = period_id;
    end if;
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
    granted bigint;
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

    -- A bigger plan during a paid period: top the period up to the new plan's allowance.
    select * into latest from adaura.billing_periods
    where subscription_id = current_.id
    order by period_start desc limit 1;
    if found and now() < latest.period_end then
        select coalesce(sum(amount), 0) into granted from adaura.credit_ledger
        where business_id = business and bucket = 'monthly' and entry_type = 'grant'
          and billing_period_id = latest.id;
        if plan_.monthly_credits > granted then
            insert into adaura.credit_ledger
                (business_id, bucket, entry_type, amount, billing_period_id, source_key, note)
            values (business, 'monthly', 'grant', plan_.monthly_credits - granted,
                    latest.id, 'upgrade:' || latest.id || ':' || plan_.id,
                    'Upgrade to ' || plan_.name)
            on conflict (business_id, bucket, entry_type, source_key) do nothing;
        end if;
    end if;
    return 'applied';
end
$$;

revoke execute on function adaura.spendable_period(uuid) from public;
grant execute on function adaura.spendable_period(uuid) to adaura_api, adaura_worker;
