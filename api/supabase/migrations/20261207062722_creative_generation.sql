-- P3.3 creative generation (FR-041, FR-043–047, FR-050–061; D33, D34, D36, D39, D40).
--
-- A generation set is one request for 3 to 5 visuals and at least 2 copy variants, made from
-- an approved plan and the campaign's inputs. The API asks for a set and its slots; the worker
-- writes everything a model or a renderer produced. Versions and format checks are append-only.
-- A set is charged per delivered slot, so each slot has its own credit hold and its own unique
-- operation key on the version it delivers.

-- 1. Assets: one job can now store several generated images, one per output slot.
alter table adaura.assets
    add column output_slot smallint not null default 0 check (output_slot between 0 and 99);
drop index adaura.assets_one_generated_per_job;
create unique index assets_one_generated_per_output
    on adaura.assets (business_id, job_id, output_slot) where kind = 'generated';
grant insert (output_slot) on adaura.assets to adaura_worker;

-- 2. Rates (sandbox placeholders, D34): a visual is charged per delivered slot, the copy set
-- once per set. The flat set rate is retired; its row stays for history.
insert into adaura.operation_rates (operation, version, credits)
values ('creative.visual', 1, 2), ('creative.copy_set', 1, 0);
update adaura.operation_rates set retired_at = now()
where operation = 'creative.set' and retired_at is null;

-- 3. Sets.
create table adaura.generation_sets (
    -- The API supplies the ID because the generation job is written before the row.
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    campaign_id uuid not null,
    plan_version_id uuid not null,
    fitting_id uuid,
    brand_version integer not null check (brand_version >= 0),
    input_fingerprint text not null check (input_fingerprint ~ '^[0-9a-f]{64}$'),
    target_visuals smallint not null check (target_visuals between 3 and 5),
    tones text[] not null default '{}' check (
        cardinality(tones) <= 2
        and tones <@ array['warm', 'playful', 'elegant', 'bold', 'festive', 'urgent',
                           'minimal', 'trustworthy']),
    language text not null check (language in ('english', 'urdu', 'roman_urdu')),
    scene text check (char_length(scene) between 1 and 200),
    status text not null default 'running' check (status in (
        'running', 'complete', 'partial', 'failed', 'stale')),
    failure_code text check (failure_code ~ '^[a-z_]{1,64}$'),
    job_id uuid not null,
    requested_by uuid not null,
    revision bigint not null default 1,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (business_id, id),
    foreign key (business_id, campaign_id) references adaura.campaigns (business_id, id),
    foreign key (business_id, plan_version_id) references adaura.plan_versions (business_id, id),
    foreign key (business_id, fitting_id) references adaura.campaign_fittings (business_id, id),
    foreign key (business_id, job_id) references adaura.jobs (business_id, id),
    foreign key (business_id, requested_by) references adaura.memberships (business_id, user_id)
);
create unique index generation_sets_one_running
    on adaura.generation_sets (business_id, campaign_id) where status = 'running';
create unique index generation_sets_one_per_job on adaura.generation_sets (business_id, job_id);
create index generation_sets_by_campaign
    on adaura.generation_sets (business_id, campaign_id, created_at desc, id desc);
create index generation_sets_running on adaura.generation_sets (job_id) where status = 'running';

-- A set is requested by the acting user from an approved plan while the content is editable.
-- Locking the campaign row first means the set and the campaign's inputs cannot disagree at
-- the moment of the request. Errors: AD006 locked or not approved.
create function adaura.guard_generation_set_insert() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
    v_campaign adaura.campaigns;
    v_approved boolean;
    v_fitting adaura.campaign_fittings;
begin
    if v_actor is null then
        raise exception 'a generation set needs an acting user' using errcode = 'AD005';
    end if;
    select * into v_campaign from adaura.campaigns c
    where c.business_id = new.business_id and c.id = new.campaign_id for update;
    if v_campaign.id is null or v_campaign.status not in ('draft', 'review') then
        raise exception 'the campaign content is locked' using errcode = 'AD006';
    end if;
    select exists (
        select 1 from adaura.approvals a
        where a.business_id = new.business_id and a.campaign_id = new.campaign_id
          and a.gate = 'g1' and a.target_id = new.plan_version_id
          and a.decision = 'approved' and a.superseded_at is null
    ) into v_approved;
    if not v_approved then
        raise exception 'a generation set needs the approved plan' using errcode = 'AD006';
    end if;
    if v_campaign.presentation_mode = 'on_model' then
        select * into v_fitting from adaura.campaign_fittings f
        where f.business_id = new.business_id and f.id = new.fitting_id;
        if v_fitting.id is null or v_fitting.campaign_id <> new.campaign_id
           or v_fitting.status <> 'accepted' then
            raise exception 'an on-model set needs the accepted fitting' using errcode = '23514';
        end if;
    elsif new.fitting_id is not null then
        raise exception 'a product-only set has no fitting' using errcode = '23514';
    end if;
    new.requested_by := v_actor;
    new.status := 'running';
    new.failure_code := null;
    new.revision := 1;
    new.created_at := now();
    new.updated_at := new.created_at;
    return new;
end
$$;

create trigger generation_sets_guard_insert before insert on adaura.generation_sets
    for each row execute function adaura.guard_generation_set_insert();

-- The only moves a set can make:
--   worker (no acting user): running -> complete | partial | failed | stale
--   member (API):            complete | partial | failed -> running   (retry missing, new job)
--                            complete | partial | failed -> stale     (its inputs changed)
-- Errors: AD007 role not allowed to reopen.
create function adaura.guard_generation_set_update() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
    v_role adaura.member_role;
begin
    if new.id <> old.id or new.business_id <> old.business_id
       or new.campaign_id <> old.campaign_id or new.plan_version_id <> old.plan_version_id
       or new.fitting_id is distinct from old.fitting_id
       or new.brand_version <> old.brand_version
       or new.input_fingerprint <> old.input_fingerprint
       or new.target_visuals <> old.target_visuals or new.tones <> old.tones
       or new.language <> old.language or new.scene is distinct from old.scene
       or new.requested_by <> old.requested_by or new.created_at <> old.created_at then
        raise exception 'a set''s identity cannot change' using errcode = '42501';
    end if;
    if old.status = 'running' then
        if v_actor is not null or new.job_id <> old.job_id
           or new.status not in ('complete', 'partial', 'failed', 'stale') then
            raise exception 'only the worker closes a running set' using errcode = '42501';
        end if;
        if new.status <> 'failed' then
            new.failure_code := null;
        end if;
    elsif v_actor is not null and current_user <> 'adaura_worker'
          and old.status in ('complete', 'partial', 'failed')
          and new.status in ('running', 'stale') then
        new.failure_code := null;
        if new.status = 'running' then
            select m.role into v_role from adaura.memberships m
            where m.business_id = new.business_id and m.user_id = v_actor
              and m.state = 'active';
            if v_role is null or v_role not in ('owner', 'editor') then
                raise exception 'role not allowed to reopen a set' using errcode = 'AD007';
            end if;
            if new.job_id = old.job_id then
                raise exception 'a reopened set needs its new job' using errcode = '23514';
            end if;
        else
            new.job_id := old.job_id;
        end if;
    else
        raise exception 'a set cannot move from % to %', old.status, new.status
            using errcode = '42501';
    end if;
    new.revision := old.revision + 1;
    new.updated_at := now();
    return new;
end
$$;

create trigger generation_sets_guard_update before update on adaura.generation_sets
    for each row execute function adaura.guard_generation_set_update();

-- 4. Items: one row per slot of a set.
create table adaura.creative_items (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    set_id uuid not null,
    kind text not null check (kind in ('visual', 'copy')),
    slot smallint not null check (slot between 1 and 5),
    treatment text check (treatment in ('studio', 'lifestyle', 'promotional')),
    status text not null default 'pending' check (status in (
        'pending', 'ready', 'failed', 'blocked')),
    attempts smallint not null default 0 check (attempts between 0 and 20),
    failure_code text check (failure_code ~ '^[a-z_]{1,64}$'),
    current_version_id uuid,
    revision bigint not null default 1,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (business_id, id),
    unique (business_id, set_id, kind, slot),
    foreign key (business_id, set_id) references adaura.generation_sets (business_id, id),
    check ((kind = 'visual') = (treatment is not null)),
    check ((status in ('failed', 'blocked')) = (failure_code is not null)),
    check (status <> 'ready' or current_version_id is not null)
);
create index creative_items_by_set on adaura.creative_items (business_id, set_id, kind, slot);

-- 5. Versions: append-only. Every picture and every text a slot ever showed stays readable.
create table adaura.creative_versions (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    item_id uuid not null,
    number integer not null check (number > 0),
    origin text not null check (origin in (
        'generated', 'regenerated', 'edited', 'instructed', 'cropped', 'overlay', 'repaired',
        'restored', 'recommendation')),
    parent_version_id uuid,
    asset_id uuid,
    phash text check (phash ~ '^[0-9a-f]{16}$'),
    width integer check (width between 1 and 10000),
    height integer check (height between 1 and 10000),
    aspect text check (aspect in ('1:1', '4:5')),
    copy jsonb check (jsonb_typeof(copy) = 'object'),
    overlays jsonb not null default '[]' check (
        jsonb_typeof(overlays) = 'array' and jsonb_array_length(overlays) <= 3),
    model text check (char_length(model) between 1 and 100),
    prompt_version text check (char_length(prompt_version) between 1 and 50),
    operation_key text not null check (char_length(operation_key) between 1 and 200),
    job_id uuid not null,
    created_by uuid not null,
    created_at timestamptz not null default now(),
    unique (business_id, id),
    unique (business_id, item_id, number),
    -- A rerun of a job finds what its first run delivered.
    unique (business_id, operation_key),
    foreign key (business_id, item_id) references adaura.creative_items (business_id, id),
    foreign key (business_id, parent_version_id)
        references adaura.creative_versions (business_id, id),
    foreign key (business_id, asset_id) references adaura.assets (business_id, id),
    foreign key (business_id, job_id) references adaura.jobs (business_id, id),
    foreign key (business_id, created_by) references adaura.memberships (business_id, user_id),
    check ((asset_id is not null) <> (copy is not null)),
    check (asset_id is null or (phash is not null and width is not null and height is not null
                                and aspect is not null)),
    check (asset_id is not null or jsonb_array_length(overlays) = 0)
);
create unique index creative_versions_one_per_asset
    on adaura.creative_versions (business_id, asset_id) where asset_id is not null;
alter table adaura.creative_items
    add constraint creative_items_current_version_fkey
    foreign key (business_id, current_version_id)
    references adaura.creative_versions (business_id, id);

-- An item is created by the acting user with its set, and always starts empty.
create function adaura.guard_creative_item_insert() returns trigger
language plpgsql set search_path = ''
as $$
begin
    if adaura.current_user_id() is null then
        raise exception 'a slot needs an acting user' using errcode = 'AD005';
    end if;
    new.status := 'pending';
    new.attempts := 0;
    new.failure_code := null;
    new.current_version_id := null;
    new.revision := 1;
    new.created_at := now();
    new.updated_at := new.created_at;
    return new;
end
$$;

create trigger creative_items_guard_insert before insert on adaura.creative_items
    for each row execute function adaura.guard_creative_item_insert();

-- A member can only put a failed or blocked slot back to pending (retry missing). The worker
-- writes every outcome; a ready slot shows a version of its own.
create function adaura.guard_creative_item_update() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
    v_owner uuid;
begin
    if new.id <> old.id or new.business_id <> old.business_id or new.set_id <> old.set_id
       or new.kind <> old.kind or new.slot <> old.slot
       or new.treatment is distinct from old.treatment or new.created_at <> old.created_at then
        raise exception 'a slot''s identity cannot change' using errcode = '42501';
    end if;
    if v_actor is not null and current_user <> 'adaura_worker' then
        if old.status not in ('failed', 'blocked') or new.status <> 'pending' then
            raise exception 'a member can only retry a failed slot' using errcode = '42501';
        end if;
        new.attempts := 0;
        new.failure_code := null;
        new.current_version_id := old.current_version_id;
    else
        if new.status = 'pending' and old.status <> 'pending' then
            raise exception 'only a member reopens a slot' using errcode = '42501';
        end if;
        if new.status in ('pending', 'ready') then
            new.failure_code := null;
        end if;
        if new.current_version_id is distinct from old.current_version_id then
            select v.item_id into v_owner from adaura.creative_versions v
            where v.business_id = new.business_id and v.id = new.current_version_id;
            if v_owner is distinct from new.id then
                raise exception 'a slot shows only its own versions' using errcode = '23514';
            end if;
        end if;
    end if;
    new.revision := old.revision + 1;
    new.updated_at := now();
    return new;
end
$$;

create trigger creative_items_guard_update before update on adaura.creative_items
    for each row execute function adaura.guard_creative_item_update();

-- A version is written by the worker for the job that made it. Its number, author and time
-- come from the database; a picture must be the checked image that same job stored.
create function adaura.guard_creative_version_insert() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_item adaura.creative_items;
    v_asset adaura.assets;
    v_requester uuid;
begin
    if adaura.current_user_id() is not null then
        raise exception 'versions are written by the worker' using errcode = '42501';
    end if;
    select * into v_item from adaura.creative_items i
    where i.business_id = new.business_id and i.id = new.item_id for update;
    if v_item.id is null then
        raise exception 'a version needs its slot' using errcode = '23514';
    end if;
    if (v_item.kind = 'visual') <> (new.asset_id is not null) then
        raise exception 'a visual slot holds pictures and a copy slot holds text'
            using errcode = '23514';
    end if;
    select j.created_by into v_requester from adaura.jobs j
    where j.business_id = new.business_id and j.id = new.job_id;
    if v_requester is null then
        raise exception 'a version needs the job that made it' using errcode = '23514';
    end if;
    if new.asset_id is not null then
        select * into v_asset from adaura.assets a
        where a.business_id = new.business_id and a.id = new.asset_id;
        if v_asset.id is null or v_asset.kind <> 'generated'
           or v_asset.job_id is distinct from new.job_id then
            raise exception 'a visual needs the image its job made' using errcode = '23514';
        end if;
    end if;
    select coalesce(max(v.number), 0) + 1 into new.number from adaura.creative_versions v
    where v.business_id = new.business_id and v.item_id = new.item_id;
    new.created_by := v_requester;
    new.created_at := now();
    return new;
end
$$;

create trigger creative_versions_guard_insert before insert on adaura.creative_versions
    for each row execute function adaura.guard_creative_version_insert();

-- 6. Format checks: what the Feed profile said about one version. Append-only.
create table adaura.format_checks (
    id bigint generated always as identity primary key,
    business_id uuid not null references adaura.businesses (id),
    version_id uuid not null,
    profile text not null check (profile ~ '^[a-z0-9_.]{1,40}$'),
    outcome text not null check (outcome in ('passed', 'repaired', 'blocked')),
    findings jsonb not null default '[]' check (jsonb_typeof(findings) = 'array'),
    created_at timestamptz not null default now(),
    unique (business_id, version_id, profile),
    foreign key (business_id, version_id) references adaura.creative_versions (business_id, id)
);

-- 7. A set still running although its job failed joins the reconciler scan.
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
    ) g
    order by g.created_at
    limit least(greatest(p_limit, 1), 500)
$$;

-- 8. Retention (D39). Checkpoints of a run that ended more than 30 days ago are deleted; a
-- run waiting at a gate is never touched. Progress events are kept for 30 days: a listener
-- with an older cursor is told to reload.
alter table adaura.workflow_runs add column checkpoints_purged_at timestamptz;
create index workflow_runs_to_purge on adaura.workflow_runs (updated_at)
    where checkpoints_purged_at is null and status in ('completed', 'failed', 'cancelled');

create function adaura.purge_ended_threads(p_limit integer) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
    v_threads text[];
begin
    select array_agg(t.thread_id) into v_threads
    from (
        select r.thread_id from adaura.workflow_runs r
        where r.checkpoints_purged_at is null
          and r.status in ('completed', 'failed', 'cancelled')
          and r.updated_at < now() - interval '30 days'
        order by r.updated_at
        limit least(greatest(p_limit, 1), 500)
        for update skip locked
    ) t;
    if v_threads is null then
        return 0;
    end if;
    delete from adaura_checkpoint.checkpoint_writes w where w.thread_id = any (v_threads);
    delete from adaura_checkpoint.checkpoint_blobs b where b.thread_id = any (v_threads);
    delete from adaura_checkpoint.checkpoints c where c.thread_id = any (v_threads);
    update adaura.workflow_runs r set checkpoints_purged_at = now()
    where r.thread_id = any (v_threads);
    return cardinality(v_threads);
end
$$;

create index progress_events_by_time on adaura.progress_events (created_at);

create function adaura.purge_progress_events(p_limit integer) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
    v_count integer;
begin
    with old as (
        select e.business_id, e.sequence from adaura.progress_events e
        where e.created_at < now() - interval '30 days'
        order by e.created_at
        limit least(greatest(p_limit, 1), 5000)
    )
    delete from adaura.progress_events e using old
    where e.business_id = old.business_id and e.sequence = old.sequence;
    get diagnostics v_count = row_count;
    return v_count;
end
$$;

-- 9. Access. The API asks for sets and slots; the worker writes every outcome.
alter table adaura.generation_sets enable row level security;
alter table adaura.creative_items enable row level security;
alter table adaura.creative_versions enable row level security;
alter table adaura.format_checks enable row level security;

grant select on adaura.generation_sets to adaura_api, adaura_worker;
grant insert (id, business_id, campaign_id, plan_version_id, fitting_id, brand_version,
              input_fingerprint, target_visuals, tones, language, scene, job_id)
    on adaura.generation_sets to adaura_api;
grant update (status, job_id) on adaura.generation_sets to adaura_api;
grant update (status, failure_code) on adaura.generation_sets to adaura_worker;
create policy generation_sets_in_context on adaura.generation_sets to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select on adaura.creative_items to adaura_api, adaura_worker;
grant insert (id, business_id, set_id, kind, slot, treatment) on adaura.creative_items
    to adaura_api;
grant update (status) on adaura.creative_items to adaura_api;
grant update (status, attempts, failure_code, current_version_id) on adaura.creative_items
    to adaura_worker;
create policy creative_items_in_context on adaura.creative_items to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select on adaura.creative_versions to adaura_api, adaura_worker;
grant insert (id, business_id, item_id, origin, parent_version_id, asset_id, phash, width,
              height, aspect, copy, overlays, model, prompt_version, operation_key, job_id)
    on adaura.creative_versions to adaura_worker;
create policy creative_versions_in_context on adaura.creative_versions
    to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select on adaura.format_checks to adaura_api, adaura_worker;
grant insert (business_id, version_id, profile, outcome, findings) on adaura.format_checks
    to adaura_worker;
create policy format_checks_in_context on adaura.format_checks to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

revoke execute on function
    adaura.guard_generation_set_insert(),
    adaura.guard_generation_set_update(),
    adaura.guard_creative_item_insert(),
    adaura.guard_creative_item_update(),
    adaura.guard_creative_version_insert(),
    adaura.purge_ended_threads(integer),
    adaura.purge_progress_events(integer)
    from public;
grant execute on function
    adaura.purge_ended_threads(integer),
    adaura.purge_progress_events(integer)
    to adaura_worker;
