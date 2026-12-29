-- Deleting a campaign, and what that does to the plan's campaign limit (D66).
--
-- Rows stay for billing, approvals and the content history (FR-094). A deleted campaign is
-- hidden from the API role by its policy, so every read and command answers "not found".
--
-- The limit cannot be passed by deleting and creating again: a campaign that used credits keeps
-- counting until the next monthly renewal. quota_usage counts the campaigns that exist, and a
-- deleted one that still counts is added from its own row, so nothing has to run at renewal.
--
-- Errors: AD008 the campaign is live, AD009 paid or planning work is running, AD010 the campaign
-- changed since it was read.

alter table adaura.campaigns
    add column deleted_at timestamptz,
    add column deleted_by uuid,
    -- Until when a deleted campaign still counts against the plan. Null: it does not.
    add column counts_until timestamptz,
    add constraint campaigns_deleted_whole check (
        (deleted_at is null) = (deleted_by is null)
        and (counts_until is null or deleted_at is not null)),
    add constraint campaigns_deleted_by_fkey
        foreign key (business_id, deleted_by) references adaura.memberships (business_id, user_id);

create index campaigns_still_counting on adaura.campaigns (business_id, counts_until)
    where counts_until is not null;

alter policy campaigns_in_context on adaura.campaigns
    using (business_id = (select adaura.current_business_id()) and deleted_at is null);

-- The campaigns that count against the plan now.
create function adaura.campaign_slots_in_use() returns integer
language sql stable security definer set search_path = ''
as $$
    select (coalesce((select campaign_slots_used from adaura.quota_usage
                      where business_id = b.id), 0)
            + (select count(*) from adaura.campaigns
               where business_id = b.id and counts_until > now()))::integer
    from (select adaura.require_business() as id) b
$$;

-- What deleting would do: the reason it is refused, and until when the campaign would count.
-- No row when the campaign is not there. delete_campaign decides with the same function.
create function adaura.campaign_deletion(p_campaign_id uuid)
returns table (blocked_by text, counts_until timestamptz, revision bigint)
language plpgsql stable security definer set search_path = ''
as $$
declare
    business uuid := adaura.require_business();
    c adaura.campaigns;
    work_ uuid[];
begin
    select * into c from adaura.campaigns
    where business_id = business and id = p_campaign_id and deleted_at is null;
    if not found then
        return;
    end if;
    -- Every job names what it works on. A review is free and may wait for hours, so it does not
    -- hold up a deletion.
    select coalesce(array_agg(j.id), '{}') into work_ from adaura.jobs j
    where j.business_id = business and (
        j.payload ->> 'campaign_id' = c.id::text
        or j.payload ->> 'fitting_id' in (
            select f.id::text from adaura.campaign_fittings f
            where f.business_id = business and f.campaign_id = c.id)
        or j.payload ->> 'set_id' in (
            select s.id::text from adaura.generation_sets s
            where s.business_id = business and s.campaign_id = c.id)
        or j.payload ->> 'item_id' in (
            select i.id::text from adaura.creative_items i
            join adaura.generation_sets s on s.business_id = i.business_id and s.id = i.set_id
            where i.business_id = business and s.campaign_id = c.id));
    revision := c.revision;
    -- Nothing exists at Meta before publishing. A live campaign must be ended first.
    if c.status not in ('draft', 'review', 'completed') then
        blocked_by := 'campaign_live';
    elsif exists (select 1 from adaura.jobs j where j.id = any (work_)
                  and j.status in ('queued', 'running', 'waiting_for_decision', 'retrying')) then
        blocked_by := 'work_in_progress';
    end if;
    -- An ended campaign gave its place back when it ended (D5).
    if c.status <> 'completed' and exists (
        select 1 from adaura.credit_reservations r
        where r.business_id = business and r.job_id = any (work_)
          and r.status in ('settled', 'partially_settled')) then
        select p.period_end into counts_until from adaura.billing_periods p
        where p.id = adaura.spendable_period(business) and p.period_end > now();
        -- A test entitlement has no billing period; it counts for a month.
        counts_until := coalesce(counts_until, now() + interval '1 month');
    end if;
    return next;
end
$$;

create function adaura.delete_campaign(p_campaign_id uuid, p_expected_revision bigint)
returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
    business uuid := adaura.require_business();
    actor uuid := adaura.current_user_id();
    c adaura.campaigns;
    outcome record;
begin
    if actor is null then
        raise exception 'No user in the transaction context.' using errcode = 'AD005';
    end if;
    -- Every command that starts paid work takes this lock first.
    select * into c from adaura.campaigns
    where business_id = business and id = p_campaign_id and deleted_at is null for update;
    if not found then
        raise exception 'Unknown campaign.' using errcode = 'no_data_found';
    end if;
    if c.revision <> p_expected_revision then
        raise exception 'The campaign changed.' using errcode = 'AD010';
    end if;
    select * into outcome from adaura.campaign_deletion(p_campaign_id);
    if outcome.blocked_by = 'campaign_live' then
        raise exception 'A live campaign must be ended first.' using errcode = 'AD008';
    elsif outcome.blocked_by = 'work_in_progress' then
        raise exception 'Work on this campaign is running.' using errcode = 'AD009';
    end if;
    if c.status <> 'completed' then
        perform adaura.release_slot('campaign');
    end if;
    update adaura.campaigns
    set deleted_at = now(), deleted_by = actor, counts_until = outcome.counts_until
    where business_id = business and id = p_campaign_id;
    return outcome.counts_until;
end
$$;

-- As before, but a deleted campaign that still counts takes its place in the limit.
create or replace function adaura.allocate_slot(p_kind text) returns integer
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
        if adaura.campaign_slots_in_use() >= coalesce(allowed, 0) then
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

revoke execute on function
    adaura.campaign_slots_in_use(),
    adaura.campaign_deletion(uuid),
    adaura.delete_campaign(uuid, bigint)
    from public;
grant execute on function
    adaura.campaign_slots_in_use(),
    adaura.campaign_deletion(uuid),
    adaura.delete_campaign(uuid, bigint)
    to adaura_api;
