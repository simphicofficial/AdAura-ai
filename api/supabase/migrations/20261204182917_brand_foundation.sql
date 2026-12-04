-- P2a brand foundation (FR-016 to FR-020): one current brand profile per business and an
-- append-only version log. Onboarding may be saved incomplete, so every brand field is
-- nullable; the API enforces completeness (FR-017) before a profile becomes 'complete'.
-- The M2 module in api/adaura/domain/brand owns these records.

create type adaura.brand_setup_state as enum ('not_started', 'deferred', 'complete');
create type adaura.brand_language as enum ('english', 'urdu', 'roman_urdu');

create table adaura.brand_profiles (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null unique references adaura.businesses (id),
    setup_state adaura.brand_setup_state not null default 'not_started',
    -- The onboarding step to reopen when a skipped setup resumes (1 to 4).
    return_step smallint check (return_step between 1 and 4),
    brand_name text check (length(brand_name) <= 120),
    fashion_category text check (length(fashion_category) <= 80),
    product_description text check (length(product_description) <= 2000),
    target_audience text check (length(target_audience) <= 2000),
    primary_market text check (length(primary_market) <= 200),
    copy_language adaura.brand_language,
    brand_voice text check (length(brand_voice) <= 80),
    visual_treatment text check (visual_treatment in ('studio', 'lifestyle', 'promotional')),
    accent_color text check (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
    -- Approximate monthly ad budget. The currency comes from the launch configuration.
    monthly_budget numeric(12, 2) check (monthly_budget >= 0),
    current_version integer not null default 0 check (current_version >= 0),
    updated_by uuid,
    revision bigint not null default 1,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (business_id, id),
    check (return_step is null or setup_state = 'deferred'),
    foreign key (business_id, updated_by) references adaura.memberships (business_id, user_id)
);

-- Every saved change appends a snapshot. A campaign will reference one of these (FR-020).
create table adaura.brand_versions (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    brand_profile_id uuid not null,
    version integer not null check (version > 0),
    snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
    created_by uuid,
    created_at timestamptz not null default now(),
    unique (business_id, version),
    unique (business_id, id),
    foreign key (business_id, brand_profile_id) references adaura.brand_profiles (business_id, id),
    foreign key (business_id, created_by) references adaura.memberships (business_id, user_id)
);

create trigger brand_profiles_revision before update on adaura.brand_profiles
    for each row execute function adaura.bump_revision();

alter table adaura.brand_profiles enable row level security;
alter table adaura.brand_versions enable row level security;

-- The API writes the profile. Workers read it to build generation context.
grant select, insert, update on adaura.brand_profiles to adaura_api;
grant select on adaura.brand_profiles to adaura_worker;
create policy brand_profile_in_context on adaura.brand_profiles to adaura_api
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));
create policy brand_profile_worker_read on adaura.brand_profiles for select to adaura_worker
    using (business_id = (select adaura.current_business_id()));

-- Versions are append-only: no update or delete grant exists for runtime roles.
grant select, insert on adaura.brand_versions to adaura_api;
grant select on adaura.brand_versions to adaura_worker;
create policy brand_version_in_context on adaura.brand_versions to adaura_api
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));
create policy brand_version_worker_read on adaura.brand_versions for select to adaura_worker
    using (business_id = (select adaura.current_business_id()));
