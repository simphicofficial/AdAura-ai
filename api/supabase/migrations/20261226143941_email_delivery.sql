-- Emails AdAura sends to its members (D56): each member's choices, one row per email with its
-- own state, and addresses that must not be written to again.
--
-- What must stay true:
--   * The database, not the email service, remembers what was sent: Resend forgets a repeated
--     key after 24 hours. A row therefore gives up after 23 hours (``expires_at``), so every
--     retry is one the service still recognises.
--   * A retry sends exactly the same content, so the written email is kept until the row ends
--     and removed then. No row holds an address.
--   * Reports from the service and unsubscribe links reach a row only through the functions
--     below; the API role cannot read or change deliveries.

-- A member's own choice for one kind of email. No row means the kind's default, which is on
-- for occasions.
create table adaura.email_preferences (
    business_id uuid not null,
    user_id uuid not null,
    kind text not null check (kind in ('occasions')),
    enabled boolean not null,
    updated_at timestamptz not null default now(),
    primary key (business_id, user_id, kind),
    foreign key (business_id, user_id) references adaura.memberships (business_id, user_id)
);

create table adaura.email_deliveries (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    recipient_user_id uuid not null,
    kind text not null check (kind in ('occasions')),
    status text not null default 'queued' check (status in
        ('queued', 'sending', 'sent', 'delivered', 'bounced', 'complained', 'skipped', 'failed')),
    -- {"subject", "text", "html", "unsubscribe_url"} while the email may still be sent.
    content jsonb,
    unsubscribe_hash text not null unique check (unsubscribe_hash ~ '^[0-9a-f]{64}$'),
    attempts integer not null default 0 check (attempts >= 0),
    next_attempt_at timestamptz not null default now(),
    lease_expires_at timestamptz,
    expires_at timestamptz not null default now() + interval '23 hours',
    provider text,
    message_id text,
    last_code text check (last_code ~ '^[a-z_]{1,64}$'),
    created_at timestamptz not null default now(),
    finished_at timestamptz,
    foreign key (business_id, recipient_user_id)
        references adaura.memberships (business_id, user_id),
    check ((content is not null) = (status in ('queued', 'sending'))),
    check ((lease_expires_at is not null) = (status = 'sending'))
);
create index email_deliveries_open on adaura.email_deliveries (next_attempt_at)
    where status in ('queued', 'sending');
create index email_deliveries_recent on adaura.email_deliveries (business_id, kind, created_at desc);

-- SHA-256 of a lower-case address that bounced for good or reported an email as spam. Shared by
-- all businesses, because the mailbox is the same one. An operator removes a row by hand.
create table adaura.email_suppressions (
    address_hash text primary key check (address_hash ~ '^[0-9a-f]{64}$'),
    reason text not null check (reason in ('bounced', 'complained')),
    created_at timestamptz not null default now()
);

-- An occasion's email is remembered beside its in-app alert, one per occurrence and kind.
alter table adaura.occasion_alerts drop constraint occasion_alerts_kind_check;
alter table adaura.occasion_alerts add constraint occasion_alerts_kind_check
    check (kind in ('upcoming_14d', 'email'));

-- Emails to hand out: waiting ones whose time has come, and ones whose worker died.
create function adaura.due_emails(p_limit integer)
returns table (business_id uuid, delivery_id uuid, attempts integer)
language sql stable security definer set search_path = ''
as $$
    select d.business_id, d.id, d.attempts
    from adaura.email_deliveries d
    where (d.status = 'queued' and d.next_attempt_at <= now())
       or (d.status = 'sending' and d.lease_expires_at < now())
    order by d.next_attempt_at
    limit least(greatest(p_limit, 1), 500)
$$;

create function adaura.email_blocked(p_address_hash text) returns boolean
language sql stable security definer set search_path = ''
as $$
    select exists (select 1 from adaura.email_suppressions where address_hash = p_address_hash)
$$;

-- What the service reported about an accepted email. Reports can repeat, arrive out of order
-- and arrive before the worker has saved its receipt, so a report only moves a row forward.
-- Returns false for an email that is not in this database.
create function adaura.record_email_report(
    p_delivery uuid, p_message_id text, p_report text, p_permanent boolean, p_address_hash text
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
    row_ adaura.email_deliveries;
begin
    if p_report not in ('delivered', 'bounced', 'complained', 'failed') then
        raise exception 'unknown email report' using errcode = '22023';
    end if;
    select * into row_ from adaura.email_deliveries where id = p_delivery for update;
    if not found or row_.attempts = 0
       or (row_.message_id is not null and row_.message_id <> p_message_id) then
        return false;
    end if;
    if row_.status in ('queued', 'sending', 'sent')
       or (row_.status = 'delivered' and p_report in ('bounced', 'complained')) then
        update adaura.email_deliveries
        set status = p_report, message_id = p_message_id, content = null,
            lease_expires_at = null, finished_at = coalesce(finished_at, now())
        where id = p_delivery;
    end if;
    if p_report = 'complained' or (p_report = 'bounced' and p_permanent) then
        insert into adaura.email_suppressions (address_hash, reason)
        values (p_address_hash, p_report)
        on conflict (address_hash) do nothing;
    end if;
    if p_report = 'complained' then
        insert into adaura.email_preferences (business_id, user_id, kind, enabled)
        values (row_.business_id, row_.recipient_user_id, row_.kind, false)
        on conflict (business_id, user_id, kind)
            do update set enabled = false, updated_at = now();
    end if;
    return true;
end
$$;

-- The link in an email, used without signing in. It can only turn one kind of email off for
-- the person and business it was written for. Returns that business's name, or null.
create function adaura.unsubscribe_email(p_token_hash text)
returns table (kind text, business_name text)
language plpgsql security definer set search_path = ''
as $$
declare
    row_ adaura.email_deliveries;
begin
    select * into row_ from adaura.email_deliveries d where d.unsubscribe_hash = p_token_hash;
    if not found then
        return;
    end if;
    insert into adaura.email_preferences as p (business_id, user_id, kind, enabled)
    values (row_.business_id, row_.recipient_user_id, row_.kind, false)
    on conflict on constraint email_preferences_pkey
        do update set enabled = false, updated_at = now();
    return query select row_.kind, b.name from adaura.businesses b where b.id = row_.business_id;
end
$$;

alter table adaura.email_preferences enable row level security;
alter table adaura.email_deliveries enable row level security;
alter table adaura.email_suppressions enable row level security;

-- Members read and change only their own choices; the worker reads them before it sends.
grant select, insert (business_id, user_id, kind, enabled), update (enabled, updated_at)
    on adaura.email_preferences to adaura_api;
create policy email_preference_own on adaura.email_preferences to adaura_api
    using (business_id = (select adaura.current_business_id())
           and user_id = (select adaura.current_user_id()))
    with check (business_id = (select adaura.current_business_id())
                and user_id = (select adaura.current_user_id()));
grant select on adaura.email_preferences to adaura_worker;
create policy email_preference_in_context on adaura.email_preferences for select to adaura_worker
    using (business_id = (select adaura.current_business_id()));

grant select, insert, update on adaura.email_deliveries to adaura_worker;
create policy email_delivery_in_context on adaura.email_deliveries to adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));
-- email_suppressions has no grants: only the functions above touch it.

revoke execute on function
    adaura.due_emails(integer),
    adaura.email_blocked(text),
    adaura.record_email_report(uuid, text, text, boolean, text),
    adaura.unsubscribe_email(text)
    from public;
grant execute on function adaura.due_emails(integer) to adaura_worker;
grant execute on function adaura.email_blocked(text) to adaura_api, adaura_worker;
grant execute on function
    adaura.record_email_report(uuid, text, text, boolean, text),
    adaura.unsubscribe_email(text)
    to adaura_api;
