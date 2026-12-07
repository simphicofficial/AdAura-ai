-- P3.2 models and fittings (FR-042, D2, D35), AI usage metering and the spend guard (D37, D40).
--
-- A model is an uploaded photo with recorded consent or an image a worker generated. A fitting
-- is the campaign's main product image on its selected model: the API asks for it, the worker
-- writes the result, and an Owner or Editor accepts or rejects it. The API can never create or
-- alter AI output and the worker can never decide. Generated files are separate assets under
-- their own storage prefix, inserted by the worker already checked. Every model call writes
-- one append-only usage row, which the daily caps are summed from.

-- 1. Assets: model photos (uploads) and generated images (worker output).
alter table adaura.assets
    drop constraint assets_kind_check,
    drop constraint assets_check,
    drop constraint assets_check1,
    drop constraint assets_check2,
    drop constraint assets_check4,
    alter column declared_content_type drop not null,
    alter column declared_bytes drop not null,
    alter column original_key drop not null,
    -- Set when the stored files were deleted. A removed asset has no view link.
    add column removed_at timestamptz,
    add constraint assets_kind_check check (kind in ('product', 'model_photo', 'generated')),
    -- A generated image has no upload: no original, no declared facts, and always its job.
    add constraint assets_upload_facts check (
        ((kind = 'generated') = (original_key is null))
        and ((kind = 'generated') = (declared_content_type is null))
        and ((kind = 'generated') = (declared_bytes is null))
        and (kind <> 'generated' or (original_sha256 is null and job_id is not null))),
    -- Paths come from the row's own IDs. Uploads live under a/, generated files under g/.
    add constraint assets_original_key_path check (
        original_key is null
        or original_key = 'b/' || business_id::text || '/a/' || id::text || '/original.'
           || case declared_content_type when 'image/jpeg' then 'jpg' else 'png' end),
    add constraint assets_clean_key_path check (
        clean_key is null
        or clean_key = 'b/' || business_id::text
           || case kind when 'generated' then '/g/' else '/a/' end || id::text
           || '/clean.' || case content_type when 'image/jpeg' then 'jpg' else 'png' end),
    add constraint assets_preview_key_path check (
        preview_key is null
        or preview_key = 'b/' || business_id::text
           || case kind when 'generated' then '/g/' else '/a/' end || id::text || '/preview.jpg'),
    add constraint assets_ready_facts check (status <> 'ready' or (
        clean_key is not null and preview_key is not null and content_type is not null
        and byte_size is not null and width is not null and height is not null
        and sha256 is not null and validator_version is not null
        and (kind = 'generated' or original_sha256 is not null))),
    add constraint assets_generated_ready check (kind <> 'generated' or status = 'ready'),
    add constraint assets_removed_ready check (removed_at is null or status = 'ready');

-- A rerun of a generation job finds the image its first run stored.
create unique index assets_one_generated_per_job on adaura.assets (business_id, job_id)
    where kind = 'generated';

-- An upload is always pending and belongs to the acting user. A generated image is written by
-- the worker (no acting user) already checked, and belongs to the user who asked for its job.
create or replace function adaura.guard_asset_insert() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
    v_requester uuid;
begin
    new.created_at := now();
    new.rejection_reason := null;
    new.original_sha256 := null;
    new.swept_at := null;
    new.removed_at := null;
    if new.kind = 'generated' then
        if v_actor is not null then
            raise exception 'generated images are written by the worker' using errcode = '42501';
        end if;
        select j.created_by into v_requester from adaura.jobs j
        where j.business_id = new.business_id and j.id = new.job_id;
        if v_requester is null then
            raise exception 'a generated image needs the job that made it'
                using errcode = '23514';
        end if;
        new.created_by := v_requester;
        new.status := 'ready';
        new.declared_content_type := null;
        new.declared_bytes := null;
        new.original_key := null;
        new.checked_at := now();
        return new;
    end if;
    if v_actor is null then
        raise exception 'an upload needs an acting user' using errcode = 'AD005';
    end if;
    new.created_by := v_actor;
    new.status := 'pending';
    new.clean_key := null;
    new.preview_key := null;
    new.content_type := null;
    new.byte_size := null;
    new.width := null;
    new.height := null;
    new.sha256 := null;
    new.validator_version := null;
    new.job_id := null;
    new.checked_at := null;
    return new;
end
$$;

-- An asset is decided once. Its identity, declared facts and path never change, the check job
-- is linked once, and after the decision only the sweep and removal markers may be set, once.
create or replace function adaura.guard_asset_update() returns trigger
language plpgsql set search_path = ''
as $$
begin
    if new.id <> old.id or new.business_id <> old.business_id or new.kind <> old.kind
       or new.declared_content_type is distinct from old.declared_content_type
       or new.declared_bytes is distinct from old.declared_bytes
       or new.original_key is distinct from old.original_key
       or new.created_by <> old.created_by or new.created_at <> old.created_at then
        raise exception 'an asset''s identity cannot change' using errcode = '42501';
    end if;
    if old.job_id is not null and new.job_id is distinct from old.job_id then
        raise exception 'the check job is linked once' using errcode = '42501';
    end if;
    if old.status <> 'pending' then
        if new.status <> old.status
           or new.rejection_reason is distinct from old.rejection_reason
           or new.clean_key is distinct from old.clean_key
           or new.preview_key is distinct from old.preview_key
           or new.content_type is distinct from old.content_type
           or new.byte_size is distinct from old.byte_size
           or new.width is distinct from old.width or new.height is distinct from old.height
           or new.sha256 is distinct from old.sha256
           or new.original_sha256 is distinct from old.original_sha256
           or new.validator_version is distinct from old.validator_version then
            raise exception 'an asset is decided once' using errcode = '42501';
        end if;
        new.checked_at := old.checked_at;
        if old.swept_at is not null then
            new.swept_at := old.swept_at;
        elsif new.swept_at is not null then
            new.swept_at := now();
        end if;
        if old.removed_at is not null then
            new.removed_at := old.removed_at;
        elsif new.removed_at is not null then
            new.removed_at := now();
        end if;
        return new;
    end if;
    new.swept_at := null;
    new.removed_at := null;
    new.checked_at := case when new.status = 'pending' then null else now() end;
    return new;
end
$$;

-- Only a ready product image whose files still exist can be a creative input.
create or replace function adaura.guard_creative_input_image() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_status text;
    v_kind text;
    v_removed timestamptz;
begin
    select a.status, a.kind, a.removed_at into v_status, v_kind, v_removed
    from adaura.assets a
    where a.business_id = new.business_id and a.id = new.asset_id;
    if v_status is distinct from 'ready' or v_kind is distinct from 'product'
       or v_removed is not null then
        raise exception 'a creative input needs a ready product image'
            using errcode = '23514';
    end if;
    return new;
end
$$;

-- 2. Models.
create table adaura.fashion_models (
    -- The API supplies the ID because the generation job is written before the row.
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    display_name text not null check (char_length(btrim(display_name)) between 1 and 80),
    source text not null check (source in ('uploaded', 'generated')),
    status text not null check (status in ('generating', 'ready', 'failed')),
    asset_id uuid,
    consent_statement_version text check (char_length(consent_statement_version) between 1 and 40),
    consent_confirmed_by uuid,
    consent_confirmed_at timestamptz,
    description jsonb check (jsonb_typeof(description) = 'object'),
    job_id uuid,
    model text check (char_length(model) between 1 and 100),
    prompt_version text check (char_length(prompt_version) between 1 and 50),
    failure_code text check (failure_code ~ '^[a-z_]{1,64}$'),
    archived_at timestamptz,
    files_removed_at timestamptz,
    revision bigint not null default 1,
    created_by uuid not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (business_id, id),
    foreign key (business_id, asset_id) references adaura.assets (business_id, id),
    foreign key (business_id, job_id) references adaura.jobs (business_id, id),
    foreign key (business_id, created_by) references adaura.memberships (business_id, user_id),
    foreign key (business_id, consent_confirmed_by)
        references adaura.memberships (business_id, user_id),
    -- A photo of a real person is usable only with a recorded consent (D35).
    check (source <> 'uploaded' or (
        consent_statement_version is not null and consent_confirmed_by is not null
        and consent_confirmed_at is not null and job_id is null and description is null
        and status = 'ready')),
    check (source <> 'generated' or (
        consent_statement_version is null and consent_confirmed_by is null
        and consent_confirmed_at is null and job_id is not null and description is not null)),
    check (status <> 'ready' or asset_id is not null),
    check ((status = 'failed') = (failure_code is not null)),
    check (files_removed_at is null or archived_at is not null)
);
create index fashion_models_by_business_created
    on adaura.fashion_models (business_id, created_at desc, id desc);
create unique index fashion_models_one_per_asset on adaura.fashion_models (business_id, asset_id)
    where asset_id is not null;
create unique index fashion_models_one_per_job on adaura.fashion_models (business_id, job_id)
    where job_id is not null;
create index fashion_models_generating on adaura.fashion_models (job_id)
    where status = 'generating';
create index fashion_models_to_purge on adaura.fashion_models (archived_at)
    where archived_at is not null and files_removed_at is null;

-- The author, the consent record and the first status come from the database. An uploaded
-- model needs a ready model photo; a generated one starts without an image.
create function adaura.guard_model_insert() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
    v_asset adaura.assets;
begin
    if v_actor is null then
        raise exception 'a model needs an acting user' using errcode = 'AD005';
    end if;
    new.created_by := v_actor;
    new.created_at := now();
    new.updated_at := new.created_at;
    new.revision := 1;
    new.archived_at := null;
    new.files_removed_at := null;
    new.model := null;
    new.prompt_version := null;
    new.failure_code := null;
    if new.source = 'uploaded' then
        select * into v_asset from adaura.assets a
        where a.business_id = new.business_id and a.id = new.asset_id;
        if v_asset.id is null or v_asset.kind <> 'model_photo' or v_asset.status <> 'ready'
           or v_asset.removed_at is not null then
            raise exception 'a model needs a ready model photo' using errcode = '23514';
        end if;
        new.status := 'ready';
        new.consent_confirmed_by := v_actor;
        new.consent_confirmed_at := now();
        new.description := null;
        new.job_id := null;
    else
        new.status := 'generating';
        new.asset_id := null;
        new.consent_statement_version := null;
        new.consent_confirmed_by := null;
        new.consent_confirmed_at := null;
    end if;
    return new;
end
$$;

create trigger fashion_models_guard_insert before insert on adaura.fashion_models
    for each row execute function adaura.guard_model_insert();

-- A model's identity and consent never change. Archiving and file removal are one-way and
-- stamped here. Only the worker finishes a generation, once, with the image its job made.
create function adaura.guard_model_update() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
    v_asset adaura.assets;
begin
    if new.id <> old.id or new.business_id <> old.business_id or new.source <> old.source
       or new.display_name <> old.display_name
       or new.created_by <> old.created_by or new.created_at <> old.created_at
       or new.consent_statement_version is distinct from old.consent_statement_version
       or new.consent_confirmed_by is distinct from old.consent_confirmed_by
       or new.consent_confirmed_at is distinct from old.consent_confirmed_at
       or new.description is distinct from old.description
       or new.job_id is distinct from old.job_id then
        raise exception 'a model''s identity cannot change' using errcode = '42501';
    end if;
    if old.archived_at is not null then
        new.archived_at := old.archived_at;
    elsif new.archived_at is not null then
        new.archived_at := now();
    end if;
    if old.files_removed_at is not null then
        new.files_removed_at := old.files_removed_at;
    elsif new.files_removed_at is not null then
        new.files_removed_at := now();
    end if;
    if old.status = 'generating' and new.status <> 'generating' then
        if v_actor is not null then
            raise exception 'only the worker finishes a generated model'
                using errcode = '42501';
        end if;
        if new.status = 'ready' then
            select * into v_asset from adaura.assets a
            where a.business_id = new.business_id and a.id = new.asset_id;
            if v_asset.id is null or v_asset.kind <> 'generated'
               or v_asset.job_id is distinct from old.job_id then
                raise exception 'a generated model needs the image its job made'
                    using errcode = '23514';
            end if;
        else
            new.asset_id := null;
        end if;
    elsif new.status <> old.status
          or new.asset_id is distinct from old.asset_id
          or new.model is distinct from old.model
          or new.prompt_version is distinct from old.prompt_version
          or new.failure_code is distinct from old.failure_code then
        raise exception 'a model''s outcome is written once' using errcode = '42501';
    end if;
    new.revision := old.revision + 1;
    new.updated_at := now();
    return new;
end
$$;

create trigger fashion_models_guard_update before update on adaura.fashion_models
    for each row execute function adaura.guard_model_update();

-- 3. The campaign's selected model.
alter table adaura.campaigns
    add column model_id uuid,
    add constraint campaigns_business_id_model_id_fkey
        foreign key (business_id, model_id) references adaura.fashion_models (business_id, id);
create index campaigns_by_model on adaura.campaigns (business_id, model_id)
    where model_id is not null;

-- A campaign can select only a ready, unarchived model, on the on-model path, while its
-- content is still editable. Clearing the selection has the same lock.
create function adaura.guard_campaign_model() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_model adaura.fashion_models;
begin
    if new.model_id is not distinct from old.model_id then
        return new;
    end if;
    if old.status not in ('draft', 'review') then
        raise exception 'the campaign content is locked' using errcode = 'AD006';
    end if;
    if new.model_id is not null then
        select * into v_model from adaura.fashion_models m
        where m.business_id = new.business_id and m.id = new.model_id;
        if v_model.id is null or v_model.status <> 'ready' or v_model.archived_at is not null
           or new.presentation_mode <> 'on_model' then
            raise exception 'a campaign on a model needs a ready model that is not archived'
                using errcode = '23514';
        end if;
    end if;
    return new;
end
$$;

create trigger campaigns_guard_model before update of model_id on adaura.campaigns
    for each row execute function adaura.guard_campaign_model();

-- 4. Fittings.
create table adaura.campaign_fittings (
    -- The API supplies the ID because the generation job is written before the row.
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    campaign_id uuid not null,
    model_id uuid not null,
    product_asset_id uuid not null,
    input_fingerprint text not null check (input_fingerprint ~ '^[0-9a-f]{64}$'),
    status text not null default 'generating' check (status in (
        'generating', 'generated', 'accepted', 'rejected', 'superseded', 'failed')),
    result_asset_id uuid,
    model text check (char_length(model) between 1 and 100),
    prompt_version text check (char_length(prompt_version) between 1 and 50),
    failure_code text check (failure_code ~ '^[a-z_]{1,64}$'),
    job_id uuid not null,
    requested_by uuid not null,
    decided_by uuid,
    decided_at timestamptz,
    revision bigint not null default 1,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (business_id, id),
    unique (business_id, job_id),
    foreign key (business_id, campaign_id) references adaura.campaigns (business_id, id),
    foreign key (business_id, model_id) references adaura.fashion_models (business_id, id),
    foreign key (business_id, product_asset_id) references adaura.assets (business_id, id),
    foreign key (business_id, result_asset_id) references adaura.assets (business_id, id),
    foreign key (business_id, job_id) references adaura.jobs (business_id, id),
    foreign key (business_id, requested_by) references adaura.memberships (business_id, user_id),
    foreign key (business_id, decided_by) references adaura.memberships (business_id, user_id),
    check (status not in ('generated', 'accepted', 'rejected') or result_asset_id is not null),
    check ((status = 'failed') = (failure_code is not null)),
    check (status not in ('accepted', 'rejected')
           or (decided_by is not null and decided_at is not null)),
    check ((decided_by is null) = (decided_at is null))
);
-- One accepted and one running fitting per campaign.
create unique index campaign_fittings_one_accepted
    on adaura.campaign_fittings (business_id, campaign_id) where status = 'accepted';
create unique index campaign_fittings_one_generating
    on adaura.campaign_fittings (business_id, campaign_id) where status = 'generating';
create index campaign_fittings_by_campaign
    on adaura.campaign_fittings (business_id, campaign_id, created_at desc, id desc);
create index campaign_fittings_by_model on adaura.campaign_fittings (business_id, model_id);
create index campaign_fittings_generating on adaura.campaign_fittings (job_id)
    where status = 'generating';

-- A fitting is requested by the acting user for the campaign's selected model and its main
-- product image, while the content is editable. Locking the campaign row first means the
-- fitting and the campaign's inputs cannot disagree at the moment of the request.
create function adaura.guard_fitting_insert() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
    v_campaign adaura.campaigns;
    v_model adaura.fashion_models;
    v_main boolean;
begin
    if v_actor is null then
        raise exception 'a fitting needs an acting user' using errcode = 'AD005';
    end if;
    select * into v_campaign from adaura.campaigns c
    where c.business_id = new.business_id and c.id = new.campaign_id for update;
    if v_campaign.id is null or v_campaign.status not in ('draft', 'review') then
        raise exception 'the campaign content is locked' using errcode = 'AD006';
    end if;
    if v_campaign.presentation_mode <> 'on_model'
       or v_campaign.model_id is distinct from new.model_id then
        raise exception 'a fitting uses the campaign''s selected model'
            using errcode = '23514';
    end if;
    select * into v_model from adaura.fashion_models m
    where m.business_id = new.business_id and m.id = new.model_id;
    if v_model.id is null or v_model.status <> 'ready' or v_model.archived_at is not null then
        raise exception 'a fitting needs a ready model that is not archived'
            using errcode = '23514';
    end if;
    select exists (
        select 1 from adaura.campaign_creative_input_images i
        join adaura.assets a on a.business_id = i.business_id and a.id = i.asset_id
        where i.business_id = new.business_id and i.campaign_id = new.campaign_id
          and i.is_primary and i.asset_id = new.product_asset_id
          and a.status = 'ready' and a.kind = 'product' and a.removed_at is null
    ) into v_main;
    if not v_main then
        raise exception 'a fitting uses the campaign''s main product image'
            using errcode = '23514';
    end if;
    new.requested_by := v_actor;
    new.status := 'generating';
    new.result_asset_id := null;
    new.model := null;
    new.prompt_version := null;
    new.failure_code := null;
    new.decided_by := null;
    new.decided_at := null;
    new.revision := 1;
    new.created_at := now();
    new.updated_at := new.created_at;
    return new;
end
$$;

create trigger campaign_fittings_guard_insert before insert on adaura.campaign_fittings
    for each row execute function adaura.guard_fitting_insert();

-- The only moves a fitting can make:
--   worker (no acting user): generating -> generated | failed | superseded
--   member (API):            generated  -> accepted | rejected | superseded
--                            accepted   -> superseded
-- A decision is made once, by an Owner or Editor, while the content is editable; accepting
-- also needs the fitting to match the campaign's current model and main image.
-- Errors: AD006 locked or stale, AD007 role not allowed.
create function adaura.guard_fitting_update() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
    v_role adaura.member_role;
    v_campaign adaura.campaigns;
    v_asset adaura.assets;
    v_archived timestamptz;
    v_main boolean;
begin
    if new.id <> old.id or new.business_id <> old.business_id
       or new.campaign_id <> old.campaign_id or new.model_id <> old.model_id
       or new.product_asset_id <> old.product_asset_id
       or new.input_fingerprint <> old.input_fingerprint or new.job_id <> old.job_id
       or new.requested_by <> old.requested_by or new.created_at <> old.created_at then
        raise exception 'a fitting''s identity cannot change' using errcode = '42501';
    end if;
    if old.status = 'generating' then
        if v_actor is not null or new.status not in ('generated', 'failed', 'superseded') then
            raise exception 'only the worker finishes a fitting' using errcode = '42501';
        end if;
        if new.status = 'failed' then
            new.result_asset_id := null;
        else
            select * into v_asset from adaura.assets a
            where a.business_id = new.business_id and a.id = new.result_asset_id;
            if v_asset.id is null or v_asset.kind <> 'generated'
               or v_asset.job_id is distinct from old.job_id then
                raise exception 'a fitting needs the image its job made'
                    using errcode = '23514';
            end if;
            new.failure_code := null;
        end if;
        new.decided_by := null;
        new.decided_at := null;
    elsif v_actor is not null and current_user <> 'adaura_worker'
          and ((old.status = 'generated'
                and new.status in ('accepted', 'rejected', 'superseded'))
               or (old.status = 'accepted' and new.status = 'superseded')) then
        new.result_asset_id := old.result_asset_id;
        new.model := old.model;
        new.prompt_version := old.prompt_version;
        new.failure_code := old.failure_code;
        new.decided_by := old.decided_by;
        new.decided_at := old.decided_at;
        if new.status in ('accepted', 'rejected') then
            select m.role into v_role from adaura.memberships m
            where m.business_id = new.business_id and m.user_id = v_actor
              and m.state = 'active';
            if v_role is null or v_role not in ('owner', 'editor') then
                raise exception 'role not allowed to decide a fitting' using errcode = 'AD007';
            end if;
            select * into v_campaign from adaura.campaigns c
            where c.business_id = new.business_id and c.id = new.campaign_id for update;
            if v_campaign.id is null or v_campaign.status not in ('draft', 'review') then
                raise exception 'the campaign content is locked' using errcode = 'AD006';
            end if;
            if new.status = 'accepted' then
                select m.archived_at into v_archived from adaura.fashion_models m
                where m.business_id = new.business_id and m.id = old.model_id;
                select exists (
                    select 1 from adaura.campaign_creative_input_images i
                    where i.business_id = new.business_id
                      and i.campaign_id = new.campaign_id
                      and i.is_primary and i.asset_id = old.product_asset_id
                ) into v_main;
                if v_campaign.presentation_mode <> 'on_model'
                   or v_campaign.model_id is distinct from old.model_id
                   or v_archived is not null or not v_main then
                    raise exception 'the fitting no longer matches the campaign'
                        using errcode = 'AD006';
                end if;
            end if;
            new.decided_by := v_actor;
            new.decided_at := now();
        end if;
    else
        raise exception 'a fitting cannot move from % to %', old.status, new.status
            using errcode = '42501';
    end if;
    new.revision := old.revision + 1;
    new.updated_at := now();
    return new;
end
$$;

create trigger campaign_fittings_guard_update before update on adaura.campaign_fittings
    for each row execute function adaura.guard_fitting_update();

-- 5. AI usage (D37): one row per model call, including failed ones. Append-only.
create table adaura.ai_usage (
    id bigint generated always as identity primary key,
    business_id uuid not null references adaura.businesses (id),
    job_id uuid,
    operation_key text not null check (char_length(operation_key) between 1 and 200),
    attempt integer not null check (attempt between 1 and 100),
    capability text not null check (capability in ('plan', 'image', 'copy', 'review', 'edit')),
    provider text not null check (provider ~ '^[a-z_]{1,40}$'),
    model text not null check (char_length(model) between 1 and 100),
    input_tokens integer not null default 0 check (input_tokens >= 0),
    output_tokens integer not null default 0 check (output_tokens >= 0),
    image_count integer not null default 0 check (image_count between 0 and 100),
    latency_ms integer not null check (latency_ms between 0 and 3600000),
    outcome text not null check (outcome in (
        'ok', 'refused', 'rate_limited', 'error', 'invalid_output')),
    estimated_usd_micros bigint not null check (estimated_usd_micros between 0 and 1000000000000),
    price_table_version text not null check (char_length(price_table_version) between 1 and 40),
    created_at timestamptz not null default now(),
    foreign key (business_id, job_id) references adaura.jobs (business_id, id)
);
create index ai_usage_by_business_time on adaura.ai_usage (business_id, created_at);
create index ai_usage_by_time on adaura.ai_usage (created_at);
create index ai_usage_by_job on adaura.ai_usage (business_id, job_id) where job_id is not null;

-- The time of a call comes from the database, so a row cannot be dated into another day.
create function adaura.stamp_ai_usage() returns trigger
language plpgsql set search_path = ''
as $$
begin
    new.created_at := now();
    return new;
end
$$;

create trigger ai_usage_stamp before insert on adaura.ai_usage
    for each row execute function adaura.stamp_ai_usage();

-- What the daily caps are checked against: this business's calls and estimated cost since
-- midnight UTC, and the platform's estimated cost. Totals only, never another business's rows.
create function adaura.ai_spend_today()
returns table (business_calls bigint, business_usd_micros bigint, platform_usd_micros bigint)
language sql stable security definer set search_path = ''
as $$
    with scope as (
        select adaura.require_business() as business_id,
               date_trunc('day', now() at time zone 'utc') at time zone 'utc' as starts_at
    )
    select
        (select count(*) from adaura.ai_usage u, scope s
         where u.business_id = s.business_id and u.created_at >= s.starts_at),
        (select coalesce(sum(u.estimated_usd_micros), 0)::bigint from adaura.ai_usage u, scope s
         where u.business_id = s.business_id and u.created_at >= s.starts_at),
        (select coalesce(sum(u.estimated_usd_micros), 0)::bigint from adaura.ai_usage u, scope s
         where u.created_at >= s.starts_at)
$$;

-- 6. Reconciler scans (worker only). Each returns IDs only; the worker then acts inside that
-- business's own RLS context. A failed job is final, so nothing here can touch live work.

-- Credit holds whose job failed without settling (the worker died for good).
create index credit_reservations_held on adaura.credit_reservations (created_at)
    where status = 'held';

create function adaura.orphaned_reservations(p_limit integer)
returns table (business_id uuid, reservation_id uuid)
language sql security definer set search_path = ''
as $$
    select r.business_id, r.id
    from adaura.credit_reservations r
    join adaura.jobs j on j.business_id = r.business_id and j.id = r.job_id
    where r.status = 'held' and j.status = 'failed'
      and coalesce(j.finished_at, j.updated_at) < now() - interval '5 minutes'
    order by r.created_at
    limit least(greatest(p_limit, 1), 500)
$$;

-- Models and fittings still marked generating although their job failed.
create function adaura.orphaned_generations(p_limit integer)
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
    ) g
    order by g.created_at
    limit least(greatest(p_limit, 1), 500)
$$;

-- Models archived more than 30 days ago whose files are still stored (D35).
create function adaura.models_to_purge(p_limit integer)
returns table (business_id uuid, model_id uuid, asset_id uuid)
language sql security definer set search_path = ''
as $$
    select m.business_id, m.id, m.asset_id
    from adaura.fashion_models m
    where m.archived_at < now() - interval '30 days' and m.files_removed_at is null
      and m.asset_id is not null
    order by m.archived_at
    limit least(greatest(p_limit, 1), 500)
$$;

-- 7. Access. The API creates uploads, models, fitting requests and decisions; the worker
-- writes every AI outcome, generated image and usage row.
grant insert (id, business_id, kind, job_id, clean_key, preview_key, content_type, byte_size,
              width, height, sha256, validator_version)
    on adaura.assets to adaura_worker;
grant update (removed_at) on adaura.assets to adaura_worker;

alter table adaura.fashion_models enable row level security;
alter table adaura.campaign_fittings enable row level security;
alter table adaura.ai_usage enable row level security;

grant select on adaura.fashion_models to adaura_api, adaura_worker;
grant insert (id, business_id, display_name, source, asset_id, consent_statement_version,
              description, job_id)
    on adaura.fashion_models to adaura_api;
grant update (archived_at) on adaura.fashion_models to adaura_api;
grant update (status, asset_id, model, prompt_version, failure_code, files_removed_at)
    on adaura.fashion_models to adaura_worker;
create policy fashion_models_in_context on adaura.fashion_models to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant update (model_id) on adaura.campaigns to adaura_api;

grant select on adaura.campaign_fittings to adaura_api, adaura_worker;
grant insert (id, business_id, campaign_id, model_id, product_asset_id, input_fingerprint,
              job_id)
    on adaura.campaign_fittings to adaura_api;
grant update (status) on adaura.campaign_fittings to adaura_api;
grant update (status, result_asset_id, model, prompt_version, failure_code)
    on adaura.campaign_fittings to adaura_worker;
create policy campaign_fittings_in_context on adaura.campaign_fittings
    to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select on adaura.ai_usage to adaura_api, adaura_worker;
grant insert (business_id, job_id, operation_key, attempt, capability, provider, model,
              input_tokens, output_tokens, image_count, latency_ms, outcome,
              estimated_usd_micros, price_table_version)
    on adaura.ai_usage to adaura_worker;
create policy ai_usage_in_context on adaura.ai_usage to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

revoke execute on function
    adaura.guard_model_insert(),
    adaura.guard_model_update(),
    adaura.guard_campaign_model(),
    adaura.guard_fitting_insert(),
    adaura.guard_fitting_update(),
    adaura.stamp_ai_usage(),
    adaura.ai_spend_today(),
    adaura.orphaned_reservations(integer),
    adaura.orphaned_generations(integer),
    adaura.models_to_purge(integer)
    from public;
grant execute on function adaura.ai_spend_today() to adaura_api, adaura_worker;
grant execute on function
    adaura.orphaned_reservations(integer),
    adaura.orphaned_generations(integer),
    adaura.models_to_purge(integer)
    to adaura_worker;
