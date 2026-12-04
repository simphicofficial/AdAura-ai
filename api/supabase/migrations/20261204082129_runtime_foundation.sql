-- P1 runtime foundation (FR-119 to FR-126): transactional outbox, webhook inbox, idempotency,
-- workflow runs, jobs, ordered progress events, notifications and the audit log.
-- The M9 campaign core in api/adaura/domain/campaigns owns these records.

create type adaura.queue_pool as enum ('interactive', 'publish', 'batch');
create type adaura.job_status as enum (
    'queued', 'running', 'waiting_for_decision', 'retrying', 'succeeded', 'failed'
);
create type adaura.run_status as enum (
    'running', 'waiting_for_decision', 'completed', 'failed', 'cancelled'
);
create type adaura.webhook_provider as enum ('clerk', 'paddle', 'meta');

-- Work intent written in the same transaction as the state change. The scheduler relay
-- claims rows, enqueues them on Taskiq and marks them dispatched.
create table adaura.outbox (
    id uuid primary key default gen_random_uuid(),
    business_id uuid references adaura.businesses (id),
    operation_key text not null unique check (operation_key <> ''),
    pool adaura.queue_pool not null,
    task_name text not null check (task_name <> ''),
    payload jsonb not null default '{}' check (jsonb_typeof(payload) = 'object'),
    available_at timestamptz not null default now(),
    attempts integer not null default 0 check (attempts >= 0),
    locked_until timestamptz,
    dispatched_at timestamptz,
    last_error text,
    created_at timestamptz not null default now()
);
create index outbox_pending on adaura.outbox (available_at) where dispatched_at is null;

-- Verified provider events are saved before acknowledgement and processed idempotently.
create table adaura.inbox_events (
    id uuid primary key default gen_random_uuid(),
    provider adaura.webhook_provider not null,
    provider_event_id text not null check (provider_event_id <> ''),
    event_type text not null,
    occurred_at timestamptz,
    payload jsonb not null,
    business_id uuid references adaura.businesses (id),
    received_at timestamptz not null default now(),
    processed_at timestamptz,
    attempts integer not null default 0 check (attempts >= 0),
    last_error text,
    unique (provider, provider_event_id)
);
create index inbox_unprocessed on adaura.inbox_events (received_at) where processed_at is null;

create table adaura.idempotency_keys (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    user_id uuid not null,
    command text not null check (command <> ''),
    idempotency_key text not null check (length(idempotency_key) between 1 and 255),
    request_hash text not null,
    response_status integer,
    response_body jsonb,
    operation_id uuid,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null default now() + interval '24 hours',
    unique (business_id, user_id, command, idempotency_key),
    foreign key (business_id, user_id) references adaura.memberships (business_id, user_id)
);
create index idempotency_expiry on adaura.idempotency_keys (expires_at);

-- One LangGraph thread per run. Checkpoints live in their own schema and pool.
create table adaura.workflow_runs (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    graph_name text not null check (graph_name <> ''),
    graph_version text not null check (graph_version <> ''),
    thread_id text not null unique default gen_random_uuid()::text,
    status adaura.run_status not null default 'running',
    subject_type text,
    subject_id uuid,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (business_id, id)
);

create table adaura.jobs (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    workflow_run_id uuid,
    kind text not null check (kind <> ''),
    operation_key text not null check (operation_key <> ''),
    pool adaura.queue_pool not null,
    stage text,
    status adaura.job_status not null default 'queued',
    attempt integer not null default 0 check (attempt >= 0),
    max_attempts integer not null default 3 check (max_attempts >= 1),
    description text not null check (description <> ''),
    user_message text,
    correlation_id uuid not null default gen_random_uuid(),
    created_by uuid,
    lease_owner text,
    lease_expires_at timestamptz,
    revision bigint not null default 1,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    started_at timestamptz,
    finished_at timestamptz,
    unique (business_id, operation_key),
    unique (business_id, id),
    foreign key (business_id, workflow_run_id) references adaura.workflow_runs (business_id, id),
    foreign key (business_id, created_by) references adaura.memberships (business_id, user_id)
);
create index jobs_active on adaura.jobs (business_id, created_at desc)
    where status in ('queued', 'running', 'waiting_for_decision', 'retrying');
create index jobs_leases on adaura.jobs (lease_expires_at) where status in ('running', 'retrying');

-- Durable, gap-free progress stream per business. Inserting an event locks the business's
-- stream row until commit, so sequence order matches commit order for SSE replay.
create table adaura.progress_streams (
    business_id uuid primary key references adaura.businesses (id),
    last_sequence bigint not null default 0
);

create table adaura.progress_events (
    business_id uuid not null references adaura.businesses (id),
    sequence bigint not null,
    job_id uuid,
    event_type text not null check (event_type <> ''),
    step text,
    outcome text,
    message text,
    data jsonb not null default '{}' check (jsonb_typeof(data) = 'object'),
    created_at timestamptz not null default now(),
    primary key (business_id, sequence),
    foreign key (business_id, job_id) references adaura.jobs (business_id, id)
);

create table adaura.notifications (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    recipient_user_id uuid not null,
    kind text not null check (kind <> ''),
    title text not null check (title <> ''),
    body text,
    link text,
    job_id uuid,
    created_at timestamptz not null default now(),
    read_at timestamptz,
    unique (business_id, id),
    foreign key (business_id, recipient_user_id) references adaura.memberships (business_id, user_id),
    foreign key (business_id, job_id) references adaura.jobs (business_id, id)
);
create index notifications_unread on adaura.notifications
    (business_id, recipient_user_id, created_at desc) where read_at is null;

-- Append-only record of decisions and external effects.
create table adaura.audit_log (
    id bigint generated always as identity primary key,
    business_id uuid not null references adaura.businesses (id),
    actor_user_id uuid references adaura.users (id),
    actor_role adaura.member_role,
    action text not null check (action <> ''),
    target_type text not null check (target_type <> ''),
    target_id text,
    details jsonb not null default '{}' check (jsonb_typeof(details) = 'object'),
    request_id text,
    correlation_id uuid,
    occurred_at timestamptz not null default now()
);
create index audit_by_business on adaura.audit_log (business_id, occurred_at desc);

create trigger workflow_runs_touch before update on adaura.workflow_runs
    for each row execute function adaura.touch_updated_at();
create trigger jobs_revision before update on adaura.jobs
    for each row execute function adaura.bump_revision();

create function adaura.assign_progress_sequence() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    update adaura.progress_streams
    set last_sequence = last_sequence + 1
    where business_id = new.business_id
    returning last_sequence into new.sequence;
    if new.sequence is null then
        raise exception 'Business % has no progress stream.', new.business_id
            using errcode = 'foreign_key_violation';
    end if;
    return new;
end
$$;

create trigger progress_events_sequence before insert on adaura.progress_events
    for each row execute function adaura.assign_progress_sequence();

create function adaura.open_progress_stream() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    insert into adaura.progress_streams (business_id) values (new.id)
    on conflict (business_id) do nothing;
    return null;
end
$$;

create trigger businesses_progress_stream after insert on adaura.businesses
    for each row execute function adaura.open_progress_stream();

insert into adaura.progress_streams (business_id)
select id from adaura.businesses
on conflict (business_id) do nothing;

-- Relay operations cross tenants, so they are narrow privileged functions for the worker role.
create function adaura.claim_outbox(p_limit integer, p_lease interval default interval '30 seconds')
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

create function adaura.mark_outbox_dispatched(p_ids uuid[]) returns integer
language sql security definer set search_path = ''
as $$
    with dispatched as (
        update adaura.outbox
        set dispatched_at = now(), locked_until = null, last_error = null
        where id = any(p_ids) and dispatched_at is null
        returning 1
    )
    select count(*)::integer from dispatched
$$;

grant execute on function
    adaura.claim_outbox(integer, interval),
    adaura.mark_outbox_dispatched(uuid[])
    to adaura_worker;

alter table adaura.outbox enable row level security;
alter table adaura.inbox_events enable row level security;
alter table adaura.idempotency_keys enable row level security;
alter table adaura.workflow_runs enable row level security;
alter table adaura.jobs enable row level security;
alter table adaura.progress_streams enable row level security;
alter table adaura.progress_events enable row level security;
alter table adaura.notifications enable row level security;
alter table adaura.audit_log enable row level security;

-- Outbox: tenant work from either process. Only the worker queues platform-wide work.
grant insert on adaura.outbox to adaura_api, adaura_worker;
create policy outbox_tenant_insert on adaura.outbox for insert to adaura_api
    with check (business_id = (select adaura.current_business_id()));
create policy outbox_worker_insert on adaura.outbox for insert to adaura_worker
    with check (business_id is null or business_id = (select adaura.current_business_id()));

-- Inbox: webhook handlers save events; workers process them.
grant insert on adaura.inbox_events to adaura_api;
grant select, update on adaura.inbox_events to adaura_worker;
create policy inbox_receive on adaura.inbox_events for insert to adaura_api with check (true);
create policy inbox_process_read on adaura.inbox_events for select to adaura_worker using (true);
create policy inbox_process_update on adaura.inbox_events for update to adaura_worker
    using (true) with check (true);

grant select, insert, update on adaura.idempotency_keys to adaura_api;
create policy idempotency_in_context on adaura.idempotency_keys to adaura_api
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select on adaura.workflow_runs to adaura_api;
grant select, insert, update on adaura.workflow_runs to adaura_worker;
create policy workflow_run_in_context on adaura.workflow_runs to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select, insert on adaura.jobs to adaura_api;
grant select, insert, update on adaura.jobs to adaura_worker;
create policy job_in_context on adaura.jobs to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select, insert on adaura.progress_events to adaura_api, adaura_worker;
create policy progress_event_in_context on adaura.progress_events to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

-- Members see and mark only their own notifications.
grant select, update (read_at) on adaura.notifications to adaura_api;
grant select, insert on adaura.notifications to adaura_worker;
create policy notification_recipient on adaura.notifications for select to adaura_api
    using (
        business_id = (select adaura.current_business_id())
        and recipient_user_id = (select adaura.current_user_id())
    );
create policy notification_mark_read on adaura.notifications for update to adaura_api
    using (
        business_id = (select adaura.current_business_id())
        and recipient_user_id = (select adaura.current_user_id())
    )
    with check (
        business_id = (select adaura.current_business_id())
        and recipient_user_id = (select adaura.current_user_id())
    );
create policy notification_in_context on adaura.notifications to adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

-- Audit log: insert and read only. No update or delete grant exists for runtime roles.
grant select, insert on adaura.audit_log to adaura_api, adaura_worker;
create policy audit_in_context on adaura.audit_log to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));
