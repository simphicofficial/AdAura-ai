-- P2.1 campaign records (FR-020, FR-024, FR-030, FR-032, FR-092, FR-093, FR-095).
--
-- A campaign belongs to one business and keeps the brand version it was created from (FR-020):
-- a composite foreign key makes the snapshot a version of the same business. Draft creation
-- takes a campaign slot through adaura.allocate_slot in the same transaction (D5). The
-- lifecycle in DATA-AND-API is enforced here as well as in the domain, every status change is
-- appended to campaign_status_history by a definer trigger, and Completed releases the slot.
-- Runtime roles cannot delete campaigns or rewrite their business, brand snapshot or creator.

create type adaura.campaign_status as enum (
    'draft', 'review', 'submitting', 'submitted', 'platform_review', 'scheduled', 'active',
    'paused', 'rejected', 'failed', 'completed'
);
create type adaura.campaign_objective as enum ('awareness', 'traffic', 'engagement', 'sales');
create type adaura.presentation_mode as enum ('on_model', 'product_only');

create table adaura.campaigns (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    brand_version_id uuid not null,
    name text not null check (length(btrim(name)) between 1 and 120),
    objective adaura.campaign_objective not null,
    product_name text not null check (length(btrim(product_name)) between 1 and 120),
    product_description text check (length(product_description) <= 2000),
    presentation_mode adaura.presentation_mode not null,
    status adaura.campaign_status not null default 'draft',
    -- The workflow step shown beside the status (brief, studio, review, ...). Free text so
    -- later milestones add steps without a migration; the API validates the value.
    stage text not null default 'brief' check (stage ~ '^[a-z_]{1,40}$'),
    created_by uuid not null,
    updated_by uuid,
    revision bigint not null default 1,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (business_id, id),
    foreign key (business_id, brand_version_id)
        references adaura.brand_versions (business_id, id),
    foreign key (business_id, created_by) references adaura.memberships (business_id, user_id),
    foreign key (business_id, updated_by) references adaura.memberships (business_id, user_id)
);

-- Desk listing: newest change first within a business, optionally by status (FR-092).
create index campaigns_by_business_updated
    on adaura.campaigns (business_id, updated_at desc, id desc);
create index campaigns_by_business_status
    on adaura.campaigns (business_id, status, updated_at desc, id desc);

create table adaura.campaign_status_history (
    id bigint generated always as identity primary key,
    business_id uuid not null,
    campaign_id uuid not null,
    from_status adaura.campaign_status,
    to_status adaura.campaign_status not null,
    changed_by uuid,
    changed_at timestamptz not null default now(),
    foreign key (business_id, campaign_id) references adaura.campaigns (business_id, id)
);
create index campaign_status_history_by_campaign
    on adaura.campaign_status_history (business_id, campaign_id, id);

-- The lifecycle table in DATA-AND-API ("Lifecycle and external effects"). The domain module
-- adaura/domain/campaigns/lifecycle.py holds the same table; a unit test keeps them equal.
create function adaura.campaign_transition_allowed(
    p_from adaura.campaign_status, p_to adaura.campaign_status
) returns boolean
language sql immutable set search_path = ''
as $$
    select (p_from::text, p_to::text) in (
        ('draft', 'review'),
        ('review', 'draft'), ('review', 'submitting'),
        ('submitting', 'submitted'), ('submitting', 'failed'),
        ('failed', 'submitting'), ('failed', 'review'),
        ('submitted', 'platform_review'),
        ('submitted', 'rejected'), ('platform_review', 'rejected'),
        ('submitted', 'scheduled'), ('submitted', 'active'),
        ('platform_review', 'scheduled'), ('platform_review', 'active'),
        ('rejected', 'review'),
        ('scheduled', 'active'), ('scheduled', 'paused'), ('active', 'paused'),
        ('paused', 'scheduled'), ('paused', 'active'),
        ('scheduled', 'completed'), ('active', 'completed'), ('paused', 'completed')
    )
$$;

-- Runs as the caller before every write. The acting user comes from the transaction context,
-- never from the request: an insert records the creator and an update the editor. Business,
-- brand snapshot and creator are immutable, and status moves only along the lifecycle.
create function adaura.guard_campaign_write() returns trigger
language plpgsql set search_path = ''
as $$
declare
    actor uuid := adaura.current_user_id();
begin
    if tg_op = 'INSERT' then
        if actor is null then
            raise exception 'No user in the transaction context.' using errcode = 'AD005';
        end if;
        new.created_by := actor;
        new.updated_by := null;
        new.revision := 1;
        new.created_at := now();
        new.updated_at := new.created_at;
        return new;
    end if;
    if new.business_id <> old.business_id or new.brand_version_id <> old.brand_version_id
       or new.created_by <> old.created_by or new.created_at <> old.created_at
       or new.id <> old.id then
        raise exception 'A campaign''s business, brand snapshot and creator cannot change.'
            using errcode = 'check_violation';
    end if;
    if new.status <> old.status
       and not adaura.campaign_transition_allowed(old.status, new.status) then
        raise exception 'Campaign status cannot move from % to %.', old.status, new.status
            using errcode = 'check_violation';
    end if;
    -- Workers act without a user; they name the user whose decision they carry out.
    new.updated_by := coalesce(actor, new.updated_by);
    new.revision := old.revision + 1;
    new.updated_at := now();
    return new;
end
$$;

create trigger campaigns_guard before insert or update on adaura.campaigns
    for each row execute function adaura.guard_campaign_write();

-- New campaigns start as drafts. Definer: history is append-only and runtime roles have no
-- insert grant on it, so a recorded change cannot be forged.
create function adaura.record_campaign_status() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    if tg_op = 'INSERT' then
        if new.status <> 'draft' then
            raise exception 'A new campaign starts as a draft.' using errcode = 'check_violation';
        end if;
        insert into adaura.campaign_status_history
            (business_id, campaign_id, from_status, to_status, changed_by)
        values (new.business_id, new.id, null, new.status, new.created_by);
    elsif new.status <> old.status then
        insert into adaura.campaign_status_history
            (business_id, campaign_id, from_status, to_status, changed_by)
        values (new.business_id, new.id, old.status, new.status, new.updated_by);
        -- D5: a campaign holds its slot through every nonterminal state; Completed frees it.
        if new.status = 'completed' then
            perform adaura.release_slot('campaign');
        end if;
    end if;
    return new;
end
$$;

create trigger campaigns_status_history after insert or update of status on adaura.campaigns
    for each row execute function adaura.record_campaign_status();

alter table adaura.campaigns enable row level security;
alter table adaura.campaign_status_history enable row level security;

-- The API creates drafts and edits the eligible fields. Column grants leave the business,
-- brand snapshot, creator and timestamps out of reach; there is no delete grant.
grant select on adaura.campaigns to adaura_api;
grant insert (business_id, brand_version_id, name, objective, product_name,
              product_description, presentation_mode)
    on adaura.campaigns to adaura_api;
grant update (name, objective, product_name, product_description, presentation_mode, status,
              stage, updated_by)
    on adaura.campaigns to adaura_api;
create policy campaigns_in_context on adaura.campaigns to adaura_api
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

-- Workers read campaigns now and move their status in later milestones (P4 publishing).
grant select on adaura.campaigns to adaura_worker;
grant update (status, stage, updated_by) on adaura.campaigns to adaura_worker;
create policy campaigns_worker_in_context on adaura.campaigns to adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select on adaura.campaign_status_history to adaura_api, adaura_worker;
create policy campaign_history_in_context on adaura.campaign_status_history
    for select to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()));

-- Cloud test support (no login): a role that may only grant sandbox test entitlements, so
-- integration tests can give fresh businesses campaign slots. An operator enables login on
-- the test project only; it has no table access and cannot read tenant data.
do $$
begin
    if not exists (select from pg_roles where rolname = 'adaura_test_ops') then
        create role adaura_test_ops nologin;
    end if;
end
$$;
grant usage on schema adaura to adaura_test_ops;

revoke execute on function
    adaura.campaign_transition_allowed(adaura.campaign_status, adaura.campaign_status),
    adaura.guard_campaign_write(),
    adaura.record_campaign_status()
    from public;
grant execute on function
    adaura.campaign_transition_allowed(adaura.campaign_status, adaura.campaign_status)
    to adaura_api, adaura_worker;
grant execute on function
    adaura.grant_test_entitlement(uuid, text, integer, integer, text) to adaura_test_ops;
