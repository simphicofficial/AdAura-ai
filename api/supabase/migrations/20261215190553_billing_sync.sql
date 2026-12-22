-- P6 Paddle sandbox billing (FR-128 to FR-140, D52).
--
-- A browser return grants nothing. Only a verified Paddle webhook, processed by a worker,
-- changes subscriptions, billing periods or credits:
--   * The API's webhook route calls receive_paddle_event, which saves the event in the inbox
--     and queues its processing through the outbox in one transaction.
--   * The batch worker reads the subscription back from Paddle and applies that snapshot only
--     when it is newer, so events arriving twice, late or out of order converge.
--   * Grants are keyed on Paddle IDs (the transaction for a period or a top-up, the adjustment
--     for a refund), so a replay grants once.
-- The business is bound on the server: checkout writes a checkout_sessions row and sends its
-- ID to Paddle as custom data. An event whose custom data names no session of that business
-- is recorded as unmatched and grants nothing.

-- Display price of a catalog row. Placeholder sandbox amounts; a change inserts a new
-- version (D23), so rows are never edited.
alter table adaura.plan_catalog
    add column price_minor integer check (price_minor >= 0),
    add column currency text check (currency ~ '^[A-Z]{3}$'),
    add check ((price_minor is null) = (currency is null));

-- The Paddle customer that pays for a business. Paddle customers are unique by email, so one
-- owner's businesses may share a customer; portal sessions are scoped by subscription.
create table adaura.paddle_customers (
    business_id uuid primary key references adaura.businesses (id),
    paddle_customer_id text not null check (paddle_customer_id ~ '^ctm_[a-z0-9]+$'),
    created_at timestamptz not null default now()
);

create type adaura.checkout_status as enum ('open', 'completed', 'expired');

-- One server-created Paddle transaction. Its ID travels to Paddle as custom data and comes
-- back on every event for the transaction and for the subscription it creates.
create table adaura.checkout_sessions (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    plan_id uuid not null references adaura.plan_catalog (id),
    kind adaura.catalog_kind not null,
    paddle_transaction_id text unique check (paddle_transaction_id ~ '^txn_[a-z0-9]+$'),
    status adaura.checkout_status not null default 'open',
    created_by uuid not null,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null default now() + interval '24 hours',
    completed_at timestamptz,
    unique (business_id, id),
    check (expires_at > created_at),
    check ((status = 'completed') = (completed_at is not null)),
    foreign key (business_id, created_by) references adaura.memberships (business_id, user_id)
);
-- Two checkouts started at once for the same business meet here: one wins, the other reuses
-- it. A top-up may be bought while a subscription checkout is open, so only that kind is
-- limited.
create unique index checkout_sessions_one_open_subscription on adaura.checkout_sessions
    (business_id) where status = 'open' and kind = 'subscription';

-- What Paddle says will happen next: a scheduled cancellation or pause, and the next charge.
alter table adaura.subscriptions
    add column scheduled_change text check (scheduled_change in ('cancel', 'pause', 'resume')),
    add column scheduled_change_at timestamptz,
    add column next_billed_at timestamptz,
    add check ((scheduled_change is null) = (scheduled_change_at is null));

-- How the worker ended an event: applied, ignored (nothing to do), unmatched (no session of
-- this business), conflict (a second open subscription) or failed (after the last attempt).
alter table adaura.inbox_events
    add column outcome text check (outcome in ('applied', 'ignored', 'unmatched', 'conflict',
                                               'failed'));

alter table adaura.paddle_customers enable row level security;
alter table adaura.checkout_sessions enable row level security;

-- Checkout runs in the API with the Owner's tenant context; the worker reads sessions to
-- match events and marks them completed.
grant select, insert on adaura.paddle_customers to adaura_api, adaura_worker;
create policy paddle_customer_in_context on adaura.paddle_customers to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select, insert, update on adaura.checkout_sessions to adaura_api;
grant select, update on adaura.checkout_sessions to adaura_worker;
create policy checkout_in_context on adaura.checkout_sessions to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

-- A paused subscription is read-only like a past-due one (D52); everything else is as in
-- 20261205110939_credits_and_quota.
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

-- API: save a verified event and queue its processing. Returns true for a new event and
-- false for a repeat, which then changes nothing. The API role may not read the inbox, so
-- this function is how it learns whether the event was new.
create function adaura.receive_paddle_event(
    p_event_id text, p_event_type text, p_occurred_at timestamptz, p_payload jsonb
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
    inbox_ uuid;
begin
    insert into adaura.inbox_events (provider, provider_event_id, event_type, occurred_at, payload)
    values ('paddle', p_event_id, p_event_type, p_occurred_at, p_payload)
    on conflict (provider, provider_event_id) do nothing
    returning id into inbox_;
    if inbox_ is null then
        return false;
    end if;
    insert into adaura.outbox (operation_key, pool, task_name, payload)
    values ('paddle-event:' || inbox_, 'batch', 'billing.process_paddle_event',
            jsonb_build_object('inbox_id', inbox_))
    on conflict (operation_key) do nothing;
    return true;
end
$$;

-- Worker: apply Paddle's current view of a subscription, only when it is newer than the one
-- stored. A past-due status starts read-only mode (FR-138) and active ends it. Moving to a
-- tier with more monthly credits during a paid period adds the difference to that period,
-- once per period and plan. Returns 'applied', 'stale' or 'conflict' (the business already
-- has another open subscription).
create function adaura.apply_subscription_snapshot(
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
    old_credits integer;
    latest adaura.billing_periods;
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

    select monthly_credits into old_credits from adaura.plan_catalog where id = current_.plan_id;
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

    if plan_.monthly_credits > old_credits then
        select * into latest from adaura.billing_periods
        where subscription_id = current_.id
        order by period_start desc limit 1;
        if found and now() < latest.period_end then
            insert into adaura.credit_ledger
                (business_id, bucket, entry_type, amount, billing_period_id, source_key, note)
            values (business, 'monthly', 'grant', plan_.monthly_credits - old_credits,
                    latest.id, 'upgrade:' || latest.id || ':' || plan_.id,
                    'Upgrade to ' || plan_.name)
            on conflict (business_id, bucket, entry_type, source_key) do nothing;
        end if;
    end if;
    return 'applied';
end
$$;

-- Worker: a paid subscription transaction opens a billing period with the plan's monthly
-- credits (FR-130). The previous period's unused credits expire. A period that arrives after
-- a newer one is already superseded, so its credits expire at once. Returns false for a
-- transaction already applied.
create function adaura.apply_paid_period(
    p_subscription text, p_transaction text, p_period_start timestamptz,
    p_period_end timestamptz
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
    business uuid := adaura.require_business();
    subscription_ adaura.subscriptions;
    plan_ adaura.plan_catalog;
    period_ uuid;
    previous uuid;
    left_over bigint;
begin
    perform 1 from adaura.quota_usage where business_id = business for update;
    select * into subscription_ from adaura.subscriptions
    where business_id = business and paddle_subscription_id = p_subscription;
    if not found then
        raise exception 'Subscription % is not recorded yet.', p_subscription
            using errcode = 'no_data_found';
    end if;
    select * into plan_ from adaura.plan_catalog where id = subscription_.plan_id;
    insert into adaura.billing_periods
        (business_id, subscription_id, plan_id, paddle_transaction_id, period_start, period_end,
         monthly_credits)
    values (business, subscription_.id, plan_.id, p_transaction, p_period_start, p_period_end,
            plan_.monthly_credits)
    on conflict do nothing
    returning id into period_;
    if period_ is null then
        return false;
    end if;
    if plan_.monthly_credits > 0 then
        insert into adaura.credit_ledger
            (business_id, bucket, entry_type, amount, billing_period_id, source_key, note)
        values (business, 'monthly', 'grant', plan_.monthly_credits, period_,
                'period:' || p_transaction, 'Monthly credits: ' || plan_.name);
    end if;

    -- Expire whatever is left in every other period except the latest one.
    for previous in
        select p.id from adaura.billing_periods p
        where p.business_id = business
          and p.id <> (select l.id from adaura.billing_periods l where l.business_id = business
                       order by l.period_start desc limit 1)
    loop
        select coalesce(sum(amount), 0) into left_over from adaura.credit_ledger
        where business_id = business and bucket = 'monthly' and billing_period_id = previous;
        if left_over > 0 then
            insert into adaura.credit_ledger
                (business_id, bucket, entry_type, amount, billing_period_id, source_key, note)
            values (business, 'monthly', 'expiry', -left_over, previous,
                    'expiry:' || previous || ':' || period_, 'Replaced by the next paid period')
            on conflict (business_id, bucket, entry_type, source_key) do nothing;
        end if;
    end loop;
    return true;
end
$$;

-- Worker: a paid top-up adds its credits, which never expire (FR-134).
create function adaura.grant_top_up(p_transaction text, p_price text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
    business uuid := adaura.require_business();
    plan_ adaura.plan_catalog;
    inserted bigint;
begin
    select * into plan_ from adaura.plan_catalog where paddle_price_id = p_price
        and kind = 'top_up';
    if not found then
        raise exception 'Unknown top-up price %.', p_price using errcode = 'no_data_found';
    end if;
    perform 1 from adaura.quota_usage where business_id = business for update;
    insert into adaura.credit_ledger (business_id, bucket, entry_type, amount, source_key, note)
    values (business, 'top_up', 'grant', plan_.top_up_credits, 'topup:' || p_transaction,
            'Top-up: ' || plan_.name)
    on conflict (business_id, bucket, entry_type, source_key) do nothing
    returning id into inserted;
    return inserted is not null;
end
$$;

-- Worker: an approved refund of a top-up removes its credits, but never more than the
-- business still has, so the balance cannot go below zero. Returns the credits removed; the
-- caller logs any shortfall.
create function adaura.correct_top_up(p_adjustment text, p_credits integer) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
    business uuid := adaura.require_business();
    available bigint;
    removed integer;
begin
    if p_credits <= 0 then
        return 0;
    end if;
    perform 1 from adaura.quota_usage where business_id = business for update;
    if exists (select 1 from adaura.credit_ledger where business_id = business
               and bucket = 'top_up' and entry_type = 'correction'
               and source_key = 'refund:' || p_adjustment) then
        return 0;
    end if;
    select coalesce(sum(amount), 0) into available from adaura.credit_ledger
    where business_id = business and bucket = 'top_up';
    removed := least(p_credits, greatest(available, 0))::integer;
    if removed > 0 then
        insert into adaura.credit_ledger (business_id, bucket, entry_type, amount, source_key, note)
        values (business, 'top_up', 'correction', -removed, 'refund:' || p_adjustment,
                'Refunded top-up');
    end if;
    return removed;
end
$$;

-- Worker: every business with an open subscription, for the daily readback from Paddle.
create function adaura.open_paddle_subscriptions()
returns table (business_id uuid, paddle_subscription_id text)
language sql stable security definer set search_path = ''
as $$
    select business_id, paddle_subscription_id from adaura.subscriptions
    where status <> 'canceled'
$$;

-- Worker: the business a recorded subscription belongs to. Renewal transactions are matched
-- this way, never by custom data alone.
create function adaura.paddle_subscription_business(p_subscription text) returns uuid
language sql stable security definer set search_path = ''
as $$
    select business_id from adaura.subscriptions where paddle_subscription_id = p_subscription
$$;

-- Worker: the business that checked out a transaction. A refund names only the transaction.
create function adaura.paddle_transaction_business(p_transaction text) returns uuid
language sql stable security definer set search_path = ''
as $$
    select business_id from adaura.checkout_sessions where paddle_transaction_id = p_transaction
$$;

revoke execute on function
    adaura.paddle_transaction_business(text),
    adaura.paddle_subscription_business(text),
    adaura.receive_paddle_event(text, text, timestamptz, jsonb),
    adaura.apply_subscription_snapshot(text, text, text, adaura.subscription_status,
        timestamptz, timestamptz, timestamptz, text, timestamptz, timestamptz),
    adaura.apply_paid_period(text, text, timestamptz, timestamptz),
    adaura.grant_top_up(text, text),
    adaura.correct_top_up(text, integer),
    adaura.open_paddle_subscriptions()
    from public;
grant execute on function adaura.receive_paddle_event(text, text, timestamptz, jsonb)
    to adaura_api;
grant execute on function
    adaura.apply_subscription_snapshot(text, text, text, adaura.subscription_status,
        timestamptz, timestamptz, timestamptz, text, timestamptz, timestamptz),
    adaura.apply_paid_period(text, text, timestamptz, timestamptz),
    adaura.grant_top_up(text, text),
    adaura.correct_top_up(text, integer),
    adaura.open_paddle_subscriptions(),
    adaura.paddle_subscription_business(text),
    adaura.paddle_transaction_business(text)
    to adaura_worker;
