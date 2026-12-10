-- P3.4 studio actions on one item (FR-048, FR-049, FR-062–065, FR-094; D38, D43).
--
-- A member can regenerate, instruct, crop, overlay, restore or hand-edit one delivered item,
-- or accept a review's recommendation. Each request is one row here, bound to one job, and
-- ends as one new version of the item. Nothing is overwritten.
--
-- What must stay true:
--   * One running operation per item, so a free overlay can never push a paid picture aside.
--   * A member starts an operation; only the worker ends it, once.
--   * A finished operation names a version of its own item made by its own job.
--   * Lock order everywhere: campaign -> set -> item. The version guard locks the item row, so
--     every caller locks the campaign before it writes an operation or a version.

-- 1. Rates (sandbox placeholders, D34). 'creative.item_regenerate' (2) exists since P1b.
insert into adaura.operation_rates (operation, version, credits)
values ('creative.copy_regenerate', 1, 1), ('creative.item_edit', 1, 2);

-- 2. A version can carry the crop it was drawn with: the ratio and a focus point as shares
-- of the source picture. Null is the whole picture. Text has no crop.
alter table adaura.creative_versions
    add column crop jsonb,
    add constraint creative_versions_crop_shape check (
        crop is null or (
            asset_id is not null and jsonb_typeof(crop) = 'object'
            and crop ->> 'aspect' in ('1:1', '4:5')
            and jsonb_typeof(crop -> 'x') = 'number' and jsonb_typeof(crop -> 'y') = 'number'
            and (crop ->> 'x')::numeric between 0 and 1
            and (crop ->> 'y')::numeric between 0 and 1));
grant insert (crop) on adaura.creative_versions to adaura_worker;

-- 3. Operations.
create table adaura.item_operations (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    campaign_id uuid not null,
    set_id uuid not null,
    item_id uuid not null,
    job_id uuid not null,
    action text not null check (action in (
        'regenerate', 'instruct', 'recommendation', 'crop', 'overlay', 'restore', 'edit')),
    -- The version the member was looking at. The result is shown only if the item still
    -- shows this one when the job finishes.
    base_version_id uuid not null,
    -- What the worker needs besides the base version: an instruction, a crop, an overlay,
    -- the version to restore or the edited text. Checked by the API before it is stored.
    params jsonb not null default '{}' check (
        jsonb_typeof(params) = 'object' and pg_column_size(params) <= 8192),
    status text not null default 'running' check (status in ('running', 'done', 'failed')),
    -- Model calls counted against a paid action. Outages and rate limits are not counted.
    attempts smallint not null default 0 check (attempts between 0 and 2),
    failure_code text check (failure_code ~ '^[a-z_]{1,64}$'),
    result_version_id uuid,
    requested_by uuid not null,
    created_at timestamptz not null default now(),
    finished_at timestamptz,
    unique (business_id, id),
    unique (business_id, job_id),
    foreign key (business_id, campaign_id) references adaura.campaigns (business_id, id),
    foreign key (business_id, set_id) references adaura.generation_sets (business_id, id),
    foreign key (business_id, item_id) references adaura.creative_items (business_id, id),
    foreign key (business_id, job_id) references adaura.jobs (business_id, id),
    foreign key (business_id, base_version_id)
        references adaura.creative_versions (business_id, id),
    foreign key (business_id, result_version_id)
        references adaura.creative_versions (business_id, id),
    foreign key (business_id, requested_by) references adaura.memberships (business_id, user_id),
    check ((status = 'failed') = (failure_code is not null)),
    check ((status = 'done') = (result_version_id is not null)),
    check ((status = 'running') = (finished_at is null))
);
create unique index item_operations_one_running
    on adaura.item_operations (business_id, item_id) where status = 'running';
-- "Is anything being worked on in this campaign or set?", asked before a new set or a retry.
create index item_operations_running
    on adaura.item_operations (business_id, campaign_id, set_id) where status = 'running';
-- The history of an item, newest first.
create index item_operations_by_item
    on adaura.item_operations (business_id, item_id, created_at desc);
create index item_operations_by_result
    on adaura.item_operations (business_id, result_version_id)
    where result_version_id is not null;

-- An operation is started by an Owner or Editor, on a ready item of a delivered set, from the
-- version that item shows, with the job that member queued. The API checks all of this under
-- the campaign, set and item locks; this guard is the backstop and takes no lock of its own.
-- Errors: AD005 no acting user, AD006 content locked or set not delivered, AD007 role.
create function adaura.guard_item_operation_insert() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
    v_role adaura.member_role;
    v_item adaura.creative_items;
    v_set adaura.generation_sets;
    v_campaign_status text;
    v_job_owner uuid;
begin
    if v_actor is null then
        raise exception 'an item action needs an acting user' using errcode = 'AD005';
    end if;
    select m.role into v_role from adaura.memberships m
    where m.business_id = new.business_id and m.user_id = v_actor and m.state = 'active';
    if v_role is null or v_role not in ('owner', 'editor') then
        raise exception 'role not allowed to change content' using errcode = 'AD007';
    end if;
    select c.status::text into v_campaign_status from adaura.campaigns c
    where c.business_id = new.business_id and c.id = new.campaign_id;
    if v_campaign_status is null or v_campaign_status not in ('draft', 'review') then
        raise exception 'the campaign content is locked' using errcode = 'AD006';
    end if;
    select * into v_set from adaura.generation_sets s
    where s.business_id = new.business_id and s.id = new.set_id;
    if v_set.id is null or v_set.campaign_id <> new.campaign_id
       or v_set.status not in ('complete', 'partial') then
        raise exception 'an item action needs a delivered set' using errcode = 'AD006';
    end if;
    select * into v_item from adaura.creative_items i
    where i.business_id = new.business_id and i.id = new.item_id;
    if v_item.id is null or v_item.set_id <> new.set_id or v_item.status <> 'ready'
       or v_item.current_version_id is distinct from new.base_version_id then
        raise exception 'an item action starts from the version a ready item shows'
            using errcode = '23514';
    end if;
    select j.created_by into v_job_owner from adaura.jobs j
    where j.business_id = new.business_id and j.id = new.job_id;
    if v_job_owner is distinct from v_actor then
        raise exception 'an item action runs under the job its member queued'
            using errcode = '23514';
    end if;
    new.requested_by := v_actor;
    new.status := 'running';
    new.attempts := 0;
    new.failure_code := null;
    new.result_version_id := null;
    new.created_at := now();
    new.finished_at := null;
    return new;
end
$$;

create trigger item_operations_guard_insert before insert on adaura.item_operations
    for each row execute function adaura.guard_item_operation_insert();

-- The only moves an operation can make, all by the worker (no acting user):
--   running -> running   counting a model call, or giving one back after an outage
--   running -> done      with a version of this item made by this job
--   running -> failed    with a reason
create function adaura.guard_item_operation_update() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_version adaura.creative_versions;
begin
    if new.id <> old.id or new.business_id <> old.business_id
       or new.campaign_id <> old.campaign_id or new.set_id <> old.set_id
       or new.item_id <> old.item_id or new.job_id <> old.job_id or new.action <> old.action
       or new.base_version_id <> old.base_version_id or new.params <> old.params
       or new.requested_by <> old.requested_by or new.created_at <> old.created_at then
        raise exception 'an operation''s identity cannot change' using errcode = '42501';
    end if;
    if adaura.current_user_id() is not null or old.status <> 'running' then
        raise exception 'only the worker ends a running operation, once'
            using errcode = '42501';
    end if;
    if abs(new.attempts - old.attempts) > 1 then
        raise exception 'model calls are counted one at a time' using errcode = '23514';
    end if;
    if new.status = 'done' then
        select * into v_version from adaura.creative_versions v
        where v.business_id = new.business_id and v.id = new.result_version_id;
        if v_version.id is null or v_version.item_id <> new.item_id
           or v_version.job_id <> new.job_id then
            raise exception 'an operation ends with the version its job made'
                using errcode = '23514';
        end if;
        new.failure_code := null;
    end if;
    new.finished_at := case when new.status = 'running' then null else now() end;
    return new;
end
$$;

create trigger item_operations_guard_update before update on adaura.item_operations
    for each row execute function adaura.guard_item_operation_update();

-- 4. An operation still running although its job failed joins the reconciler scan, with the
-- models, fittings and sets already there.
create or replace function adaura.orphaned_generations(p_limit integer)
returns table (business_id uuid, subject text, subject_id uuid)
language sql security definer set search_path = ''
as $$
    select g.business_id, g.subject, g.subject_id
    from (
        select m.business_id, 'model'::text as subject, m.id as subject_id, m.created_at
        from adaura.fashion_models m
        join adaura.jobs j on j.business_id = m.business_id and j.id = m.job_id
        where m.status = 'generating' and j.status = 'failed'
        union all
        select f.business_id, 'fitting'::text, f.id, f.created_at
        from adaura.campaign_fittings f
        join adaura.jobs j on j.business_id = f.business_id and j.id = f.job_id
        where f.status = 'generating' and j.status = 'failed'
        union all
        select s.business_id, 'set'::text, s.id, s.created_at
        from adaura.generation_sets s
        join adaura.jobs j on j.business_id = s.business_id and j.id = s.job_id
        where s.status = 'running' and j.status = 'failed'
        union all
        select o.business_id, 'operation'::text, o.id, o.created_at
        from adaura.item_operations o
        join adaura.jobs j on j.business_id = o.business_id and j.id = o.job_id
        where o.status = 'running' and j.status = 'failed'
    ) g
    order by g.created_at
    limit least(greatest(p_limit, 1), 500)
$$;

-- 5. Access. A member starts an operation; the worker ends it. No delete for anyone.
alter table adaura.item_operations enable row level security;

grant select on adaura.item_operations to adaura_api, adaura_worker;
grant insert (id, business_id, campaign_id, set_id, item_id, job_id, action, base_version_id,
              params)
    on adaura.item_operations to adaura_api;
grant update (status, attempts, failure_code, result_version_id) on adaura.item_operations
    to adaura_worker;
create policy item_operations_in_context on adaura.item_operations to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

revoke execute on function
    adaura.guard_item_operation_insert(),
    adaura.guard_item_operation_update()
    from public;
