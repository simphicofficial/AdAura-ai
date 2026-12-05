-- P1b platform runtime (FR-119 to FR-126): job leases with a token, retries from the job's own
-- task and payload, a dead-letter record, an outbox that gives up on poison rows, a scheduler
-- lease and the reconciler's cross-tenant scans. Every scan returns IDs only; the worker then
-- acts on each job inside that business's own RLS context.

-- Jobs remember what to run so a retry or the reconciler can queue them again.
alter table adaura.jobs
    add column lease_token uuid,
    add column next_attempt_at timestamptz,
    add column last_error_code text check (last_error_code ~ '^[a-z_]{1,64}$'),
    add column task_name text,
    add column payload jsonb not null default '{}' check (jsonb_typeof(payload) = 'object');

alter table adaura.outbox
    add column max_attempts integer not null default 10 check (max_attempts between 1 and 100),
    add column dead_lettered_at timestamptz;

alter table adaura.idempotency_keys add column completed_at timestamptz;

-- Work that exhausted its attempts or could never be delivered. Resolution is an operator act.
create table adaura.dead_letters (
    id uuid primary key default gen_random_uuid(),
    business_id uuid references adaura.businesses (id),
    job_id uuid,
    outbox_id uuid references adaura.outbox (id),
    task_name text not null check (task_name <> ''),
    operation_key text not null check (operation_key <> ''),
    attempts integer not null check (attempts >= 0),
    reason_code text not null check (reason_code ~ '^[a-z_]{1,64}$'),
    safe_detail text check (length(safe_detail) <= 500),
    created_at timestamptz not null default now(),
    resolved_at timestamptz,
    resolution text,
    foreign key (business_id, job_id) references adaura.jobs (business_id, id)
);
create index dead_letters_open on adaura.dead_letters (created_at) where resolved_at is null;

create table adaura.scheduler_leases (
    name text primary key check (name ~ '^[a-z_]{1,64}$'),
    holder text not null check (holder <> ''),
    expires_at timestamptz not null,
    heartbeat_at timestamptz not null default now()
);

alter table adaura.dead_letters enable row level security;
alter table adaura.scheduler_leases enable row level security;

grant select on adaura.dead_letters to adaura_api;
grant select, insert on adaura.dead_letters to adaura_worker;
create policy dead_letter_read on adaura.dead_letters for select to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()));
create policy dead_letter_record on adaura.dead_letters for insert to adaura_worker
    with check (business_id = (select adaura.current_business_id()));
-- scheduler_leases has no grants: only the definer functions below touch it.

-- The relay must never pick up a dead-lettered row again.
create or replace function adaura.claim_outbox(p_limit integer, p_lease interval default interval '30 seconds')
returns setof adaura.outbox
language plpgsql security definer set search_path = ''
as $$
begin
    if p_limit not between 1 and 500 then
        raise exception 'Claim between 1 and 500 outbox rows.' using errcode = 'invalid_parameter_value';
    end if;
    return query
    with claimed as (
        update adaura.outbox o
        set locked_until = now() + p_lease, attempts = o.attempts + 1
        where o.id in (
            select c.id from adaura.outbox c
            where c.dispatched_at is null
              and c.dead_lettered_at is null
              and c.available_at <= now()
              and (c.locked_until is null or c.locked_until < now())
            order by c.available_at
            limit p_limit
            for update skip locked
        )
        returning o.*
    )
    select * from claimed;
end
$$;

-- A failed send backs off exponentially (capped at five minutes). After max_attempts, or for
-- a task no consumer knows, the row is dead-lettered. Returns true when it was dead-lettered.
create function adaura.outbox_send_failed(p_id uuid, p_reason text, p_detail text default null)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
    row_ adaura.outbox;
    give_up boolean;
begin
    select * into row_ from adaura.outbox where id = p_id and dispatched_at is null for update;
    if not found then
        return false;
    end if;
    give_up := p_reason = 'unknown_task' or row_.attempts >= row_.max_attempts;
    update adaura.outbox
    set last_error = left(p_reason || coalesce(': ' || p_detail, ''), 500),
        locked_until = null,
        available_at = now() + least(interval '1 second' * power(2, least(row_.attempts, 9)), interval '5 minutes'),
        dead_lettered_at = case when give_up then now() end
    where id = p_id;
    if give_up then
        insert into adaura.dead_letters
            (business_id, outbox_id, task_name, operation_key, attempts, reason_code, safe_detail)
        values (row_.business_id, row_.id, row_.task_name, row_.operation_key, row_.attempts,
                p_reason, left(p_detail, 500));
    end if;
    return give_up;
end
$$;

-- One holder at a time for singleton processes such as the scheduler.
create function adaura.acquire_lease(p_name text, p_holder text, p_ttl interval)
returns boolean
language sql security definer set search_path = ''
as $$
    with taken as (
        insert into adaura.scheduler_leases as l (name, holder, expires_at, heartbeat_at)
        values (p_name, p_holder, now() + p_ttl, now())
        on conflict (name) do update
            set holder = excluded.holder, expires_at = excluded.expires_at, heartbeat_at = now()
            where l.holder = excluded.holder or l.expires_at < now()
        returning 1
    )
    select exists (select 1 from taken)
$$;

create function adaura.release_lease(p_name text, p_holder text) returns void
language sql security definer set search_path = ''
as $$
    delete from adaura.scheduler_leases where name = p_name and holder = p_holder
$$;

-- Jobs the reconciler must look at: a running attempt whose lease expired (the worker died),
-- or queued work whose message was lost (no start ten minutes after it became due).
create function adaura.stalled_jobs(p_limit integer)
returns table (business_id uuid, job_id uuid, reason text)
language sql security definer set search_path = ''
as $$
    select j.business_id, j.id,
           case when j.status = 'running' then 'lease_expired' else 'not_started' end
    from adaura.jobs j
    where (j.status = 'running' and j.lease_expires_at < now())
       or (j.status in ('queued', 'retrying')
           and coalesce(j.next_attempt_at, j.created_at) < now() - interval '10 minutes')
    order by coalesce(j.lease_expires_at, j.next_attempt_at, j.created_at)
    limit least(greatest(p_limit, 1), 500)
$$;

create function adaura.purge_idempotency_keys() returns integer
language sql security definer set search_path = ''
as $$
    with gone as (
        delete from adaura.idempotency_keys where expires_at < now() returning 1
    )
    select count(*)::integer from gone
$$;

revoke execute on all functions in schema adaura from public;
grant execute on function
    adaura.outbox_send_failed(uuid, text, text),
    adaura.acquire_lease(text, text, interval),
    adaura.release_lease(text, text),
    adaura.stalled_jobs(integer),
    adaura.purge_idempotency_keys()
    to adaura_worker;
