-- P3.1 product images and creative inputs (FR-040, D32).
--
-- Files live in one private Storage bucket that has no storage.objects policies, so only the
-- server (secret key, signed links) can reach them. An upload is a single-use intent: the API
-- creates a pending asset whose storage path is derived from its own IDs, the browser uploads
-- to a signed link, and the worker checks the bytes and writes the outcome. The API can never
-- mark an asset ready or change its file facts; the worker can never create one. A campaign's
-- creative input is 1 to 5 ready product images with exactly one primary, checked at commit.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('adaura-private', 'adaura-private', false, 10485760, array['image/jpeg', 'image/png'])
on conflict (id) do update
    set public = false,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

create table adaura.assets (
    -- The API supplies the ID because the storage path is built from it before the insert.
    id uuid primary key,
    business_id uuid not null references adaura.businesses (id),
    kind text not null check (kind in ('product')),
    status text not null default 'pending' check (status in ('pending', 'ready', 'rejected')),
    rejection_reason text check (rejection_reason in (
        'unsupported_type', 'too_large', 'too_small', 'too_many_pixels', 'corrupt',
        'missing_upload', 'storage_unavailable')),
    declared_content_type text not null
        check (declared_content_type in ('image/jpeg', 'image/png')),
    declared_bytes bigint not null check (declared_bytes between 1 and 10485760),
    original_key text not null,
    clean_key text,
    preview_key text,
    content_type text check (content_type in ('image/jpeg', 'image/png')),
    byte_size bigint check (byte_size between 1 and 104857600),
    width integer check (width between 1 and 10000),
    height integer check (height between 1 and 10000),
    sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
    original_sha256 text check (original_sha256 ~ '^[0-9a-f]{64}$'),
    validator_version text check (char_length(validator_version) between 1 and 40),
    job_id uuid,
    created_by uuid not null,
    created_at timestamptz not null default now(),
    checked_at timestamptz,
    swept_at timestamptz,
    unique (business_id, id),
    foreign key (business_id, job_id) references adaura.jobs (business_id, id),
    foreign key (business_id, created_by) references adaura.memberships (business_id, user_id),
    -- Paths come from the row's own IDs, never from a caller.
    check (original_key = 'b/' || business_id::text || '/a/' || id::text || '/original.'
           || case declared_content_type when 'image/jpeg' then 'jpg' else 'png' end),
    check (clean_key is null or clean_key = 'b/' || business_id::text || '/a/' || id::text
           || '/clean.' || case content_type when 'image/jpeg' then 'jpg' else 'png' end),
    check (preview_key is null
           or preview_key = 'b/' || business_id::text || '/a/' || id::text || '/preview.jpg'),
    check ((status = 'rejected') = (rejection_reason is not null)),
    check (status <> 'ready' or (
        clean_key is not null and preview_key is not null and content_type is not null
        and byte_size is not null and width is not null and height is not null
        and sha256 is not null and original_sha256 is not null
        and validator_version is not null)),
    check (status = 'ready' or (clean_key is null and preview_key is null))
);
create index assets_by_business_created on adaura.assets (business_id, created_at desc, id desc);
create index assets_by_job on adaura.assets (business_id, job_id) where job_id is not null;
create index assets_to_sweep on adaura.assets (created_at)
    where status = 'pending' or (status = 'rejected' and swept_at is null);

create table adaura.upload_intents (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    asset_id uuid not null,
    expires_at timestamptz not null,
    used_at timestamptz,
    created_by uuid not null,
    created_at timestamptz not null default now(),
    unique (business_id, asset_id),
    foreign key (business_id, asset_id) references adaura.assets (business_id, id)
        on delete cascade,
    foreign key (business_id, created_by) references adaura.memberships (business_id, user_id)
);

create table adaura.campaign_creative_inputs (
    business_id uuid not null references adaura.businesses (id),
    campaign_id uuid not null,
    revision bigint not null default 1,
    updated_by uuid not null,
    updated_at timestamptz not null default now(),
    primary key (business_id, campaign_id),
    foreign key (business_id, campaign_id) references adaura.campaigns (business_id, id),
    foreign key (business_id, updated_by) references adaura.memberships (business_id, user_id)
);

create table adaura.campaign_creative_input_images (
    business_id uuid not null,
    campaign_id uuid not null,
    asset_id uuid not null,
    position smallint not null check (position between 1 and 5),
    is_primary boolean not null default false,
    primary key (business_id, campaign_id, position),
    unique (business_id, campaign_id, asset_id),
    foreign key (business_id, campaign_id)
        references adaura.campaign_creative_inputs (business_id, campaign_id) on delete cascade,
    foreign key (business_id, asset_id) references adaura.assets (business_id, id)
);
create unique index creative_input_one_primary
    on adaura.campaign_creative_input_images (business_id, campaign_id) where is_primary;
create index creative_input_images_by_asset
    on adaura.campaign_creative_input_images (business_id, asset_id);

-- A new asset is always pending, belongs to the acting user and has no outcome yet.
create function adaura.guard_asset_insert() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
begin
    if v_actor is null then
        raise exception 'an upload needs an acting user' using errcode = 'AD005';
    end if;
    new.created_by := v_actor;
    new.created_at := now();
    new.status := 'pending';
    new.rejection_reason := null;
    new.clean_key := null;
    new.preview_key := null;
    new.content_type := null;
    new.byte_size := null;
    new.width := null;
    new.height := null;
    new.sha256 := null;
    new.original_sha256 := null;
    new.validator_version := null;
    new.job_id := null;
    new.checked_at := null;
    new.swept_at := null;
    return new;
end
$$;

create trigger assets_guard_insert before insert on adaura.assets
    for each row execute function adaura.guard_asset_insert();

-- An asset is decided once. Its identity, declared facts and path never change, the check job
-- is linked once, and after the decision only the sweep marker may be set.
create function adaura.guard_asset_update() returns trigger
language plpgsql set search_path = ''
as $$
begin
    if new.id <> old.id or new.business_id <> old.business_id or new.kind <> old.kind
       or new.declared_content_type <> old.declared_content_type
       or new.declared_bytes <> old.declared_bytes or new.original_key <> old.original_key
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
        return new;
    end if;
    new.swept_at := null;
    new.checked_at := case when new.status = 'pending' then null else now() end;
    return new;
end
$$;

create trigger assets_guard_update before update on adaura.assets
    for each row execute function adaura.guard_asset_update();

-- An intent belongs to the acting user and lasts ten minutes from its creation.
create function adaura.guard_upload_intent_insert() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
begin
    if v_actor is null then
        raise exception 'an upload needs an acting user' using errcode = 'AD005';
    end if;
    new.created_by := v_actor;
    new.created_at := now();
    new.expires_at := now() + interval '10 minutes';
    new.used_at := null;
    return new;
end
$$;

create trigger upload_intents_guard_insert before insert on adaura.upload_intents
    for each row execute function adaura.guard_upload_intent_insert();

-- An intent is used once, before it expires. Error AD006: expired or already used.
create function adaura.guard_upload_intent_use() returns trigger
language plpgsql set search_path = ''
as $$
begin
    if old.used_at is not null or new.used_at is null or old.expires_at <= now() then
        raise exception 'the upload intent is expired or already used' using errcode = 'AD006';
    end if;
    new.id := old.id;
    new.business_id := old.business_id;
    new.asset_id := old.asset_id;
    new.expires_at := old.expires_at;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.used_at := now();
    return new;
end
$$;

create trigger upload_intents_guard_use before update on adaura.upload_intents
    for each row execute function adaura.guard_upload_intent_use();

-- The revision, author and time of a creative input come from the database. It can change
-- only while the campaign is a draft or in review (later stages are locked).
create function adaura.guard_creative_input() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
    v_status adaura.campaign_status;
begin
    if v_actor is null then
        raise exception 'a creative input needs an acting user' using errcode = 'AD005';
    end if;
    select c.status into v_status from adaura.campaigns c
    where c.business_id = new.business_id and c.id = new.campaign_id for update;
    if v_status is null or v_status not in ('draft', 'review') then
        raise exception 'the campaign content is locked' using errcode = 'AD006';
    end if;
    if tg_op = 'UPDATE' then
        new.business_id := old.business_id;
        new.campaign_id := old.campaign_id;
        new.revision := old.revision + 1;
    else
        new.revision := 1;
    end if;
    new.updated_by := v_actor;
    new.updated_at := now();
    return new;
end
$$;

create trigger creative_inputs_guard before insert or update on adaura.campaign_creative_inputs
    for each row execute function adaura.guard_creative_input();

-- Only a ready product image can be a creative input. The foreign key already keeps the
-- image in the same business.
create function adaura.guard_creative_input_image() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_status text;
    v_kind text;
begin
    select a.status, a.kind into v_status, v_kind from adaura.assets a
    where a.business_id = new.business_id and a.id = new.asset_id;
    if v_status is distinct from 'ready' or v_kind is distinct from 'product' then
        raise exception 'a creative input needs a ready product image'
            using errcode = '23514';
    end if;
    return new;
end
$$;

create trigger creative_input_images_guard before insert or update
    on adaura.campaign_creative_input_images
    for each row execute function adaura.guard_creative_input_image();

-- At commit, a creative input holds 1 to 5 images and exactly one primary. Every change
-- updates the parent row, so this runs for every replacement.
create function adaura.check_creative_input_shape() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_count integer;
    v_primary integer;
begin
    select count(*), count(*) filter (where i.is_primary) into v_count, v_primary
    from adaura.campaign_creative_input_images i
    where i.business_id = new.business_id and i.campaign_id = new.campaign_id;
    if v_count not between 1 and 5 or v_primary <> 1 then
        raise exception 'a creative input needs 1 to 5 images and one primary'
            using errcode = '23514';
    end if;
    return null;
end
$$;

create constraint trigger creative_inputs_shape
    after insert or update on adaura.campaign_creative_inputs
    deferrable initially deferred
    for each row execute function adaura.check_creative_input_shape();

-- Scheduler sweep (worker only): uploads never completed within a day, and rejected uploads
-- whose two-hour signed link has expired, so a late upload to that path is removed too.
create function adaura.stale_uploads(p_limit integer)
returns table (business_id uuid, asset_id uuid, original_key text, status text)
language sql security definer set search_path = ''
as $$
    select a.business_id, a.id, a.original_key, a.status
    from adaura.assets a
    where (a.status = 'pending' and a.created_at < now() - interval '24 hours')
       or (a.status = 'rejected' and a.swept_at is null
           and a.checked_at < now() - interval '3 hours')
    order by a.created_at
    limit least(greatest(p_limit, 1), 500)
$$;

alter table adaura.assets enable row level security;
alter table adaura.upload_intents enable row level security;
alter table adaura.campaign_creative_inputs enable row level security;
alter table adaura.campaign_creative_input_images enable row level security;

grant select on adaura.assets to adaura_api, adaura_worker;
grant insert (id, business_id, kind, declared_content_type, declared_bytes, original_key)
    on adaura.assets to adaura_api;
grant update (job_id) on adaura.assets to adaura_api;
grant update (status, rejection_reason, clean_key, preview_key, content_type, byte_size, width,
              height, sha256, original_sha256, validator_version, swept_at)
    on adaura.assets to adaura_worker;
grant delete on adaura.assets to adaura_worker;
create policy assets_in_context on adaura.assets to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select on adaura.upload_intents to adaura_api, adaura_worker;
grant insert (business_id, asset_id) on adaura.upload_intents to adaura_api;
grant update (used_at) on adaura.upload_intents to adaura_api;
grant delete on adaura.upload_intents to adaura_worker;
create policy upload_intents_in_context on adaura.upload_intents to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select on adaura.campaign_creative_inputs to adaura_api, adaura_worker;
grant insert (business_id, campaign_id) on adaura.campaign_creative_inputs to adaura_api;
grant update (updated_at) on adaura.campaign_creative_inputs to adaura_api;
create policy creative_inputs_in_context on adaura.campaign_creative_inputs
    to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select on adaura.campaign_creative_input_images to adaura_api, adaura_worker;
grant insert (business_id, campaign_id, asset_id, position, is_primary)
    on adaura.campaign_creative_input_images to adaura_api;
grant delete on adaura.campaign_creative_input_images to adaura_api;
create policy creative_input_images_in_context on adaura.campaign_creative_input_images
    to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

revoke execute on function
    adaura.guard_asset_insert(),
    adaura.guard_asset_update(),
    adaura.guard_upload_intent_insert(),
    adaura.guard_upload_intent_use(),
    adaura.guard_creative_input(),
    adaura.guard_creative_input_image(),
    adaura.check_creative_input_shape(),
    adaura.stale_uploads(integer)
    from public;
grant execute on function adaura.stale_uploads(integer) to adaura_worker;
