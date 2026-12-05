-- P2.2 occasion calendar (FR-033–038, D6, D27, D28).
-- The shared catalog holds date rules, not dates: the domain (domain/planning) expands them
-- into occurrences. A business keeps its own region and timezone, custom occasions and date
-- overrides. Alerts are unique per occurrence so the daily scan can repeat safely.

create type adaura.market_region as enum ('PK', 'IN', 'BD');
create type adaura.occasion_kind as enum ('fixed', 'nth_weekday', 'lunar', 'maintained', 'season');

-- Region and timezone (D28). A business without a row uses PK and Asia/Karachi.
create table adaura.business_settings (
    business_id uuid primary key references adaura.businesses (id),
    region adaura.market_region not null default 'PK',
    timezone text not null default 'Asia/Karachi' check (timezone ~ '^[A-Za-z0-9_+/-]{1,64}$'),
    revision bigint not null default 1,
    updated_by uuid,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    foreign key (business_id, updated_by) references adaura.memberships (business_id, user_id)
);

-- Shared catalog (FR-033). Maintained by migrations; runtime roles only read it.
create table adaura.occasions (
    id uuid primary key default gen_random_uuid(),
    key text not null unique check (key ~ '^[a-z0-9_]{1,60}$'),
    name text not null check (name <> ''),
    kind adaura.occasion_kind not null,
    regions adaura.market_region[] not null check (cardinality(regions) > 0),
    rule jsonb not null,
    hashtags text[] not null default '{}',
    lead_days integer not null check (lead_days between 1 and 60),
    tone text not null check (tone <> ''),
    catalog_version integer not null default 1
);

-- Business-owned occasions (FR-035). A date or a date range; no region means every region.
create table adaura.business_occasions (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    name text not null check (char_length(name) between 1 and 80),
    starts_on date not null,
    ends_on date,
    region adaura.market_region,
    hashtags text[] not null default '{}' check (cardinality(hashtags) <= 5),
    lead_days integer not null default 14 check (lead_days between 1 and 60),
    note text check (char_length(note) <= 500),
    created_by uuid not null,
    created_at timestamptz not null default now(),
    unique (business_id, id),
    check (ends_on is null or (ends_on >= starts_on and ends_on - starts_on <= 120)),
    foreign key (business_id, created_by) references adaura.memberships (business_id, user_id)
);
create index business_occasions_dates on adaura.business_occasions (business_id, starts_on);

-- A business's planning date for one occurrence of a lunar or maintained occasion (FR-034).
-- The original estimate is kept for reference; other businesses are unaffected.
create table adaura.occasion_overrides (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    occasion_id uuid not null references adaura.occasions (id),
    occurrence text not null check (occurrence ~ '^[0-9]{4}$'),
    override_date date not null,
    estimated_date date not null,
    updated_by uuid not null,
    updated_at timestamptz not null default now(),
    unique (business_id, occasion_id, occurrence),
    check (abs(override_date - estimated_date) <= 3),
    foreign key (business_id, updated_by) references adaura.memberships (business_id, user_id)
);

-- One alert per occurrence and kind (FR-038). Written only by the worker's daily scan.
create table adaura.occasion_alerts (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    occasion_id uuid references adaura.occasions (id),
    business_occasion_id uuid,
    occurrence text not null check (occurrence ~ '^[0-9]{4}$'),
    kind text not null check (kind in ('upcoming_14d')),
    occasion_date date not null,
    created_at timestamptz not null default now(),
    check ((occasion_id is null) <> (business_occasion_id is null)),
    foreign key (business_id, business_occasion_id)
        references adaura.business_occasions (business_id, id) on delete cascade
);
create unique index occasion_alerts_once on adaura.occasion_alerts
    (business_id, coalesce(occasion_id, business_occasion_id), occurrence, kind);

-- Settings: revision, actor and timezone come from the database, not from the statement.
create function adaura.guard_business_settings() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
begin
    if v_actor is null then
        raise exception 'business settings need an acting user' using errcode = 'AD005';
    end if;
    if not exists (select from pg_catalog.pg_timezone_names where name = new.timezone) then
        raise exception 'unknown timezone' using errcode = '22023';
    end if;
    new.updated_by := v_actor;
    new.updated_at := now();
    if tg_op = 'INSERT' then
        new.revision := 1;
        new.created_at := now();
    else
        if new.business_id <> old.business_id then
            raise exception 'business cannot change' using errcode = '42501';
        end if;
        new.revision := old.revision + 1;
        new.created_at := old.created_at;
    end if;
    return new;
end
$$;

create trigger business_settings_guard before insert or update on adaura.business_settings
    for each row execute function adaura.guard_business_settings();

-- Custom occasions and overrides take their author from the transaction context.
create function adaura.stamp_occasion_author() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
begin
    if v_actor is null then
        raise exception 'occasion changes need an acting user' using errcode = 'AD005';
    end if;
    if tg_table_name = 'business_occasions' then
        new.created_by := v_actor;
        new.created_at := now();
    else
        new.updated_by := v_actor;
        new.updated_at := now();
    end if;
    return new;
end
$$;

create trigger business_occasions_author before insert on adaura.business_occasions
    for each row execute function adaura.stamp_occasion_author();
create trigger occasion_overrides_author before insert or update on adaura.occasion_overrides
    for each row execute function adaura.stamp_occasion_author();

-- The daily alert scan lists live businesses, IDs only, then works inside each one.
create function adaura.businesses_for_occasion_alerts(p_after uuid, p_limit integer)
returns table (business_id uuid)
language sql stable security definer set search_path = ''
as $$
    select b.id from adaura.businesses b
    where b.deleted_at is null and (p_after is null or b.id > p_after)
    order by b.id
    limit least(greatest(p_limit, 1), 500)
$$;

alter table adaura.business_settings enable row level security;
alter table adaura.occasions enable row level security;
alter table adaura.business_occasions enable row level security;
alter table adaura.occasion_overrides enable row level security;
alter table adaura.occasion_alerts enable row level security;

-- Settings: the API reads and the Owner route saves; the worker reads.
grant select on adaura.business_settings to adaura_api, adaura_worker;
grant insert (business_id, region, timezone) on adaura.business_settings to adaura_api;
grant update (region, timezone) on adaura.business_settings to adaura_api;
create policy business_settings_in_context on adaura.business_settings
    to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

-- The catalog is shared and read-only.
grant select on adaura.occasions to adaura_api, adaura_worker;
create policy occasions_readable on adaura.occasions for select to adaura_api, adaura_worker
    using (true);

grant select, delete on adaura.business_occasions to adaura_api;
grant insert (business_id, name, starts_on, ends_on, region, hashtags, lead_days, note)
    on adaura.business_occasions to adaura_api;
grant select on adaura.business_occasions to adaura_worker;
create policy business_occasions_in_context on adaura.business_occasions
    to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select, delete on adaura.occasion_overrides to adaura_api;
grant insert (business_id, occasion_id, occurrence, override_date, estimated_date)
    on adaura.occasion_overrides to adaura_api;
grant update (override_date, estimated_date) on adaura.occasion_overrides to adaura_api;
grant select on adaura.occasion_overrides to adaura_worker;
create policy occasion_overrides_in_context on adaura.occasion_overrides
    to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select, insert on adaura.occasion_alerts to adaura_worker;
create policy occasion_alerts_in_context on adaura.occasion_alerts to adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

revoke execute on function
    adaura.guard_business_settings(),
    adaura.stamp_occasion_author(),
    adaura.businesses_for_occasion_alerts(uuid, integer)
    from public;
grant execute on function adaura.businesses_for_occasion_alerts(uuid, integer) to adaura_worker;

-- Catalog v1 (D27). Rules:
--   fixed        {"month", "day"}
--   nth_weekday  {"month", "weekday" (0 = Monday), "n", "offset_days"}
--   lunar        {"month", "day", "offset_days"}  tabular islamic-civil, Friday epoch (D6)
--   maintained   {"dates": {"YYYY": "YYYY-MM-DD"}} dates that cannot be calculated here
--   season       {"start": {"month", "day"}, "end": {"month", "day"}}
insert into adaura.occasions (key, name, kind, regions, rule, hashtags, lead_days, tone) values
    ('ramadan_start', 'Ramadan begins', 'lunar', '{PK,IN,BD}',
     '{"month": 9, "day": 1, "offset_days": 0}',
     '{#Ramadan,#RamadanKareem,#RamadanCollection}', 21, 'Calm, respectful and warm'),
    ('chand_raat', 'Chand Raat', 'lunar', '{PK,IN,BD}',
     '{"month": 10, "day": 1, "offset_days": -1}',
     '{#ChandRaat,#EidShopping,#Mehndi}', 14, 'Lively, celebratory and urgent'),
    ('eid_ul_fitr', 'Eid-ul-Fitr', 'lunar', '{PK,IN,BD}',
     '{"month": 10, "day": 1, "offset_days": 0}',
     '{#EidUlFitr,#EidMubarak,#EidCollection}', 28, 'Festive, generous and family-centred'),
    ('eid_ul_adha', 'Eid-ul-Adha', 'lunar', '{PK,IN,BD}',
     '{"month": 12, "day": 10, "offset_days": 0}',
     '{#EidUlAdha,#EidMubarak,#EidCollection}', 21, 'Festive, warm and family-centred'),
    ('eid_milad_un_nabi', 'Eid Milad-un-Nabi', 'lunar', '{PK,BD}',
     '{"month": 3, "day": 12, "offset_days": 0}',
     '{#EidMiladUnNabi,#12RabiulAwal}', 10, 'Respectful and understated'),
    ('new_year', 'New Year', 'fixed', '{PK,IN,BD}',
     '{"month": 1, "day": 1}', '{#NewYear,#NewYearSale}', 14, 'Fresh and upbeat'),
    ('valentines_day', 'Valentine''s Day', 'fixed', '{PK,IN,BD}',
     '{"month": 2, "day": 14}', '{#ValentinesDay,#GiftIdeas}', 10, 'Romantic and gift-led'),
    ('independence_day_bd', 'Independence Day (Bangladesh)', 'fixed', '{BD}',
     '{"month": 3, "day": 26}', '{#IndependenceDayBD,#Bangladesh}', 10, 'Proud and celebratory'),
    ('pohela_boishakh', 'Pohela Boishakh', 'fixed', '{BD}',
     '{"month": 4, "day": 14}', '{#PohelaBoishakh,#ShubhoNoboborsho}', 21, 'Colourful and joyful'),
    ('independence_day_pk', 'Independence Day (Pakistan)', 'fixed', '{PK}',
     '{"month": 8, "day": 14}', '{#IndependenceDay,#14August,#JashneAzadi}', 14,
     'Proud, green-and-white and celebratory'),
    ('independence_day_in', 'Independence Day (India)', 'fixed', '{IN}',
     '{"month": 8, "day": 15}', '{#IndependenceDay,#15August}', 14, 'Proud and celebratory'),
    ('singles_day', '11.11 Sale', 'fixed', '{PK,IN,BD}',
     '{"month": 11, "day": 11}', '{#1111Sale,#SinglesDay}', 10, 'Deal-led and urgent'),
    ('mothers_day', 'Mother''s Day', 'nth_weekday', '{PK,IN,BD}',
     '{"month": 5, "weekday": 6, "n": 2, "offset_days": 0}',
     '{#MothersDay,#GiftForMom}', 14, 'Tender, grateful and gift-led'),
    ('black_friday', 'Black Friday / White Friday', 'nth_weekday', '{PK,IN,BD}',
     '{"month": 11, "weekday": 3, "n": 4, "offset_days": 1}',
     '{#BlackFriday,#WhiteFriday,#Sale}', 14, 'Deal-led and urgent'),
    ('holi', 'Holi', 'maintained', '{IN,BD}',
     '{"dates": {"2026": "2026-03-04", "2027": "2027-03-22"}}',
     '{#Holi,#HappyHoli,#FestiveWear}', 14, 'Vibrant and playful'),
    ('diwali', 'Diwali', 'maintained', '{IN}',
     '{"dates": {"2026": "2026-11-08", "2027": "2027-10-29"}}',
     '{#Diwali,#HappyDiwali,#FestiveCollection}', 28, 'Festive, luminous and generous'),
    ('winter_wedding_season', 'Winter wedding season', 'season', '{PK,IN,BD}',
     '{"start": {"month": 11, "day": 1}, "end": {"month": 2, "day": 28}}',
     '{#WeddingSeason,#BridalWear,#FormalWear}', 30, 'Elegant, aspirational and detailed'),
    ('summer_lawn_season', 'Summer lawn season', 'season', '{PK}',
     '{"start": {"month": 3, "day": 1}, "end": {"month": 5, "day": 31}}',
     '{#LawnCollection,#SummerLawn,#Lawn}', 21, 'Fresh, breezy and colourful');
