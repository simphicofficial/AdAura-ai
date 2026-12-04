-- P1 tenancy foundation (FR-001 to FR-005). Clerk owns identity and organization membership.
-- AdAura mirrors users, businesses and memberships so FastAPI and workers can resolve the
-- verified Clerk subject and active organization into local UUIDs and a role.
--
-- Tenant context: the API and workers set these transaction-local settings after verifying
-- the session, before touching tenant data:
--   select set_config('adaura.business_id', '<uuid>', true);
--   select set_config('adaura.user_id', '<uuid>', true);
-- Policies compare business_id with adaura.current_business_id(). No context, no rows.

-- Verification: the migration identity may switch into a runtime role (set role) to test with
-- that role's exact privileges and policies. INHERIT FALSE grants it no privileges by default.
grant adaura_api, adaura_worker to current_user with inherit false, set true;

create schema adaura;
revoke all on schema adaura from public;
grant usage on schema adaura to adaura_api, adaura_worker;

-- Supabase Data API roles never reach the application schema.
do $$
declare
    data_api_role text;
begin
    foreach data_api_role in array array['anon', 'authenticated', 'service_role'] loop
        if exists (select from pg_roles where rolname = data_api_role) then
            execute format('revoke all on schema adaura from %I', data_api_role);
        end if;
    end loop;
end
$$;

-- Functions are executable by PUBLIC unless revoked. Grant each one explicitly.
alter default privileges in schema adaura revoke execute on functions from public;

create function adaura.current_business_id() returns uuid
language sql stable set search_path = ''
as $$ select nullif(current_setting('adaura.business_id', true), '')::uuid $$;

create function adaura.current_user_id() returns uuid
language sql stable set search_path = ''
as $$ select nullif(current_setting('adaura.user_id', true), '')::uuid $$;

grant execute on function adaura.current_business_id(), adaura.current_user_id()
    to adaura_api, adaura_worker;

create function adaura.touch_updated_at() returns trigger
language plpgsql set search_path = ''
as $$
begin
    new.updated_at := now();
    return new;
end
$$;

-- Monotonic resource revision for stale-write detection.
create function adaura.bump_revision() returns trigger
language plpgsql set search_path = ''
as $$
begin
    new.revision := old.revision + 1;
    new.updated_at := now();
    return new;
end
$$;

create type adaura.member_role as enum ('owner', 'editor', 'viewer');
create type adaura.membership_state as enum ('active', 'removed');
create type adaura.invitation_state as enum ('pending', 'accepted', 'revoked', 'expired');

-- Global identities. A deleted Clerk user keeps its row as a tombstone without profile data.
create table adaura.users (
    id uuid primary key default gen_random_uuid(),
    clerk_user_id text not null unique check (clerk_user_id <> ''),
    email text,
    display_name text,
    provider_updated_at timestamptz not null,
    deleted_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    check (deleted_at is null or (email is null and display_name is null))
);

-- One Clerk Organization is one business.
create table adaura.businesses (
    id uuid primary key default gen_random_uuid(),
    clerk_org_id text not null unique check (clerk_org_id <> ''),
    name text not null,
    provider_updated_at timestamptz not null,
    deleted_at timestamptz,
    revision bigint not null default 1,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table adaura.memberships (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    user_id uuid not null references adaura.users (id),
    clerk_membership_id text unique check (clerk_membership_id <> ''),
    role adaura.member_role not null,
    state adaura.membership_state not null default 'active',
    provider_updated_at timestamptz not null,
    revision bigint not null default 1,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (business_id, user_id),
    unique (business_id, id)
);
create index memberships_user on adaura.memberships (user_id);

create table adaura.invitations (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    clerk_invitation_id text unique check (clerk_invitation_id <> ''),
    email text not null check (email <> ''),
    role adaura.member_role not null,
    state adaura.invitation_state not null default 'pending',
    invited_by uuid,
    provider_updated_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (business_id, id),
    foreign key (business_id, invited_by) references adaura.memberships (business_id, user_id)
);
create index invitations_pending on adaura.invitations (business_id) where state = 'pending';

create trigger users_touch before update on adaura.users
    for each row execute function adaura.touch_updated_at();
create trigger businesses_revision before update on adaura.businesses
    for each row execute function adaura.bump_revision();
create trigger memberships_revision before update on adaura.memberships
    for each row execute function adaura.bump_revision();
create trigger invitations_touch before update on adaura.invitations
    for each row execute function adaura.touch_updated_at();

-- Keep at least one active Owner for app-managed membership changes. Clerk projections set
-- adaura.membership_source = 'clerk' and are reconciled instead of refused. Deferred so an
-- ownership transfer can promote and demote within one transaction.
create function adaura.protect_last_owner() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    if current_setting('adaura.membership_source', true) = 'clerk' then
        return null;
    end if;
    if old.role = 'owner' and old.state = 'active'
        and exists (
            select from adaura.businesses b
            where b.id = old.business_id and b.deleted_at is null
        )
        and not exists (
            select from adaura.memberships m
            where m.business_id = old.business_id and m.role = 'owner' and m.state = 'active'
        )
    then
        raise exception 'A business needs at least one active Owner.'
            using errcode = 'check_violation',
                  hint = 'Transfer ownership before removing or demoting the last Owner.';
    end if;
    return null;
end
$$;

create constraint trigger memberships_keep_owner
    after update or delete on adaura.memberships
    deferrable initially deferred
    for each row execute function adaura.protect_last_owner();

-- Narrow, privileged lookup used before a tenant context exists. Returns only an active
-- membership of a live user in a live business.
create function adaura.resolve_member(p_clerk_user_id text, p_clerk_org_id text)
returns table (user_id uuid, business_id uuid, membership_id uuid, role adaura.member_role)
language sql stable security definer set search_path = ''
as $$
    select u.id, b.id, m.id, m.role
    from adaura.users u
    join adaura.memberships m on m.user_id = u.id
    join adaura.businesses b on b.id = m.business_id
    where u.clerk_user_id = p_clerk_user_id
      and b.clerk_org_id = p_clerk_org_id
      and u.deleted_at is null
      and b.deleted_at is null
      and m.state = 'active'
$$;

-- Idempotent Clerk projections. An event older than the stored provider timestamp is ignored,
-- so a late create cannot resurrect a deleted user, business or membership.
create function adaura.project_clerk_user(
    p_clerk_user_id text,
    p_email text,
    p_display_name text,
    p_provider_updated_at timestamptz,
    p_deleted boolean default false
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
    v_id uuid;
begin
    insert into adaura.users as u
        (clerk_user_id, email, display_name, provider_updated_at, deleted_at)
    values (
        p_clerk_user_id,
        case when p_deleted then null else p_email end,
        case when p_deleted then null else p_display_name end,
        p_provider_updated_at,
        case when p_deleted then now() end
    )
    on conflict (clerk_user_id) do update set
        email = excluded.email,
        display_name = excluded.display_name,
        provider_updated_at = excluded.provider_updated_at,
        deleted_at = case when p_deleted then coalesce(u.deleted_at, now()) end
    where u.provider_updated_at < excluded.provider_updated_at
    returning u.id into v_id;

    if v_id is null then
        select id into v_id from adaura.users where clerk_user_id = p_clerk_user_id;
    end if;
    return v_id;
end
$$;

create function adaura.project_clerk_organization(
    p_clerk_org_id text,
    p_name text,
    p_provider_updated_at timestamptz,
    p_deleted boolean default false
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
    v_id uuid;
begin
    insert into adaura.businesses as b (clerk_org_id, name, provider_updated_at, deleted_at)
    values (p_clerk_org_id, p_name, p_provider_updated_at, case when p_deleted then now() end)
    on conflict (clerk_org_id) do update set
        name = excluded.name,
        provider_updated_at = excluded.provider_updated_at,
        deleted_at = case when p_deleted then coalesce(b.deleted_at, now()) end
    where b.provider_updated_at < excluded.provider_updated_at
    returning b.id into v_id;

    if v_id is null then
        select id into v_id from adaura.businesses where clerk_org_id = p_clerk_org_id;
    end if;
    return v_id;
end
$$;

-- Returns null when the user or organization has not been projected yet. The caller retries
-- the inbox event later. The role is the local role mapped by FastAPI; unmapped roles fail
-- closed before this call.
create function adaura.project_clerk_membership(
    p_clerk_membership_id text,
    p_clerk_org_id text,
    p_clerk_user_id text,
    p_role adaura.member_role,
    p_provider_updated_at timestamptz,
    p_deleted boolean default false
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
    v_business uuid;
    v_user uuid;
    v_id uuid;
begin
    select id into v_business from adaura.businesses where clerk_org_id = p_clerk_org_id;
    select id into v_user from adaura.users where clerk_user_id = p_clerk_user_id;
    if v_business is null or v_user is null then
        return null;
    end if;
    if p_role is null and not p_deleted then
        raise exception 'An active membership needs a mapped role.' using errcode = 'not_null_violation';
    end if;

    perform set_config('adaura.membership_source', 'clerk', true);

    insert into adaura.memberships as m
        (business_id, user_id, clerk_membership_id, role, state, provider_updated_at)
    values (
        v_business,
        v_user,
        p_clerk_membership_id,
        coalesce(p_role, 'viewer'),
        case when p_deleted then 'removed' else 'active' end::adaura.membership_state,
        p_provider_updated_at
    )
    on conflict (business_id, user_id) do update set
        clerk_membership_id = excluded.clerk_membership_id,
        role = case when p_deleted then m.role else excluded.role end,
        state = excluded.state,
        provider_updated_at = excluded.provider_updated_at
    where m.provider_updated_at < excluded.provider_updated_at
    returning m.id into v_id;

    if v_id is null then
        select id into v_id from adaura.memberships
        where business_id = v_business and user_id = v_user;
    end if;
    return v_id;
end
$$;

grant execute on function
    adaura.resolve_member(text, text),
    adaura.project_clerk_user(text, text, text, timestamptz, boolean),
    adaura.project_clerk_organization(text, text, timestamptz, boolean),
    adaura.project_clerk_membership(text, text, text, adaura.member_role, timestamptz, boolean)
    to adaura_api, adaura_worker;

-- Runtime roles read identity data inside their tenant. Writes go through the projections.
alter table adaura.users enable row level security;
alter table adaura.businesses enable row level security;
alter table adaura.memberships enable row level security;
alter table adaura.invitations enable row level security;

grant select on adaura.users, adaura.businesses, adaura.memberships to adaura_api, adaura_worker;
grant select, insert, update on adaura.invitations to adaura_api, adaura_worker;

create policy business_in_context on adaura.businesses for select to adaura_api, adaura_worker
    using (id = (select adaura.current_business_id()));

create policy membership_in_context on adaura.memberships for select to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()));

create policy user_shares_business on adaura.users for select to adaura_api, adaura_worker
    using (exists (
        select from adaura.memberships m
        where m.user_id = users.id and m.business_id = (select adaura.current_business_id())
    ));

create policy invitation_in_context on adaura.invitations to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));
