-- P2.3 planning and G1 (FR-025–031, D29–D31).
-- Plan versions are immutable: a generated plan is written by the worker, an edited plan by
-- the API, and either one supersedes the current G1 approval. Approvals record the exact
-- version, its fingerprint, the actor and their role at decision time; the database rechecks
-- the role, the target version and the campaign stage before a decision is stored.
-- LangGraph checkpoints live in their own schema that only the worker can reach; graph state
-- carries IDs only, so no tenant content is stored outside RLS.

create type adaura.plan_source as enum ('generated', 'edited');
create type adaura.approval_gate as enum ('g1', 'g2', 'g3', 'g4', 'g5');
create type adaura.approval_decision as enum ('approved', 'rejected');

create table adaura.plan_versions (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    campaign_id uuid not null,
    version integer not null,
    source adaura.plan_source not null,
    brief jsonb not null check (jsonb_typeof(brief) = 'object'),
    placement text not null default 'facebook_feed' check (placement = 'facebook_feed'),
    starts_on date not null,
    ends_on date not null,
    budget_minor bigint not null check (budget_minor between 1 and 1000000000000),
    budget_kind text not null check (budget_kind in ('daily', 'lifetime')),
    currency text not null check (currency ~ '^[A-Z]{3}$'),
    fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
    model text check (char_length(model) <= 100),
    prompt_version text check (char_length(prompt_version) <= 50),
    input_refs jsonb not null default '{}' check (jsonb_typeof(input_refs) = 'object'),
    job_id uuid,
    created_by uuid,
    created_at timestamptz not null default now(),
    unique (business_id, id),
    unique (business_id, campaign_id, version),
    check (ends_on >= starts_on and ends_on - starts_on <= 90),
    check ((source = 'generated') = (job_id is not null)),
    foreign key (business_id, campaign_id) references adaura.campaigns (business_id, id),
    foreign key (business_id, job_id) references adaura.jobs (business_id, id),
    foreign key (business_id, created_by) references adaura.memberships (business_id, user_id)
);
-- A redelivered generation job writes its plan once.
create unique index plan_versions_one_per_job on adaura.plan_versions (business_id, job_id)
    where job_id is not null;

create table adaura.approvals (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    campaign_id uuid not null,
    gate adaura.approval_gate not null,
    target_id uuid not null,
    target_version integer not null check (target_version > 0),
    fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
    decision adaura.approval_decision not null,
    feedback text check (char_length(feedback) <= 1000),
    decided_by uuid not null,
    role_at_decision adaura.member_role not null,
    decided_at timestamptz not null default now(),
    superseded_at timestamptz,
    unique (business_id, id),
    foreign key (business_id, campaign_id) references adaura.campaigns (business_id, id),
    foreign key (business_id, decided_by) references adaura.memberships (business_id, user_id)
);
-- One standing approval per campaign and gate; superseded ones stay for audit.
create unique index approvals_one_standing on adaura.approvals (business_id, campaign_id, gate)
    where decision = 'approved' and superseded_at is null;
create index approvals_by_campaign on adaura.approvals (business_id, campaign_id, decided_at);

-- Version number, author and timestamps come from the database. An edited plan needs an
-- acting user (the API); a generated plan is written by the worker, which has none.
create function adaura.guard_plan_version() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
begin
    if new.source = 'edited' then
        if v_actor is null then
            raise exception 'an edited plan needs an acting user' using errcode = 'AD005';
        end if;
        new.created_by := v_actor;
    elsif v_actor is not null then
        raise exception 'generated plans are written by the worker' using errcode = '42501';
    end if;
    perform 1 from adaura.campaigns
    where business_id = new.business_id and id = new.campaign_id for update;
    select coalesce(max(version), 0) + 1 into new.version from adaura.plan_versions
    where business_id = new.business_id and campaign_id = new.campaign_id;
    new.created_at := now();
    return new;
end
$$;

create trigger plan_versions_guard before insert on adaura.plan_versions
    for each row execute function adaura.guard_plan_version();

-- A new plan version supersedes the standing G1 approval of its campaign.
create function adaura.supersede_on_new_plan() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    update adaura.approvals set superseded_at = now()
    where business_id = new.business_id and campaign_id = new.campaign_id
      and gate = 'g1' and superseded_at is null;
    return new;
end
$$;

create trigger plan_versions_supersede after insert on adaura.plan_versions
    for each row execute function adaura.supersede_on_new_plan();

-- Decisions: the actor and role come from the transaction context; the role must be allowed
-- for the gate; a G1 decision must name the latest plan version, with its fingerprint, while
-- the campaign waits at plan review. Errors: AD006 stale, AD007 role not allowed.
create function adaura.guard_approval() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
    v_role adaura.member_role;
    v_latest adaura.plan_versions;
    v_stage text;
begin
    if v_actor is null then
        raise exception 'a decision needs an acting user' using errcode = 'AD005';
    end if;
    select m.role into v_role from adaura.memberships m
    where m.business_id = new.business_id and m.user_id = v_actor and m.state = 'active';
    if v_role is null
       or (new.gate in ('g1', 'g2') and v_role not in ('owner', 'editor'))
       or (new.gate in ('g3', 'g4', 'g5') and v_role <> 'owner') then
        raise exception 'role not allowed for this gate' using errcode = 'AD007';
    end if;
    if new.gate <> 'g1' then
        raise exception 'gate not available' using errcode = 'AD006';
    end if;
    select c.stage into v_stage from adaura.campaigns c
    where c.business_id = new.business_id and c.id = new.campaign_id for update;
    select * into v_latest from adaura.plan_versions p
    where p.business_id = new.business_id and p.campaign_id = new.campaign_id
    order by p.version desc limit 1;
    if v_stage is distinct from 'plan_review' or v_latest.id is null
       or v_latest.id <> new.target_id or v_latest.version <> new.target_version
       or v_latest.fingerprint <> new.fingerprint then
        raise exception 'decision targets a stale plan' using errcode = 'AD006';
    end if;
    new.decided_by := v_actor;
    new.role_at_decision := v_role;
    new.decided_at := now();
    new.superseded_at := null;
    return new;
end
$$;

create trigger approvals_guard before insert on adaura.approvals
    for each row execute function adaura.guard_approval();

-- Withdrawing is one-way: a superseded approval never stands again.
create function adaura.guard_approval_withdrawal() returns trigger
language plpgsql set search_path = ''
as $$
begin
    if old.superseded_at is not null or new.superseded_at is null then
        raise exception 'an approval can only be withdrawn once' using errcode = '42501';
    end if;
    new.superseded_at := now();
    return new;
end
$$;

create trigger approvals_withdrawal before update on adaura.approvals
    for each row execute function adaura.guard_approval_withdrawal();

alter table adaura.plan_versions enable row level security;
alter table adaura.approvals enable row level security;

grant select on adaura.plan_versions to adaura_api, adaura_worker;
grant insert (business_id, campaign_id, source, brief, starts_on, ends_on, budget_minor,
              budget_kind, currency, fingerprint, input_refs)
    on adaura.plan_versions to adaura_api;
grant insert (business_id, campaign_id, source, brief, starts_on, ends_on, budget_minor,
              budget_kind, currency, fingerprint, model, prompt_version, input_refs, job_id)
    on adaura.plan_versions to adaura_worker;
create policy plan_versions_in_context on adaura.plan_versions to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select on adaura.approvals to adaura_api, adaura_worker;
grant insert (business_id, campaign_id, gate, target_id, target_version, fingerprint,
              decision, feedback)
    on adaura.approvals to adaura_api;
-- A material campaign edit withdraws the standing approval (FR-095, AGENT-WORKFLOW G1).
grant update (superseded_at) on adaura.approvals to adaura_api;
create policy approvals_in_context on adaura.approvals to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

revoke execute on function
    adaura.guard_plan_version(),
    adaura.supersede_on_new_plan(),
    adaura.guard_approval(),
    adaura.guard_approval_withdrawal()
    from public;

-- LangGraph checkpoints (D31). Pinned DDL of langgraph-checkpoint-postgres 3.2 migrations
-- 0–9; the runtime never calls setup(). Only the worker can use the schema. Threads are
-- workflow_runs.thread_id values and the state holds IDs, never tenant content.
create schema adaura_checkpoint;
revoke all on schema adaura_checkpoint from public;

create table adaura_checkpoint.checkpoint_migrations (
    v integer primary key
);
create table adaura_checkpoint.checkpoints (
    thread_id text not null,
    checkpoint_ns text not null default '',
    checkpoint_id text not null,
    parent_checkpoint_id text,
    type text,
    checkpoint jsonb not null,
    metadata jsonb not null default '{}',
    primary key (thread_id, checkpoint_ns, checkpoint_id)
);
create table adaura_checkpoint.checkpoint_blobs (
    thread_id text not null,
    checkpoint_ns text not null default '',
    channel text not null,
    version text not null,
    type text not null,
    blob bytea,
    primary key (thread_id, checkpoint_ns, channel, version)
);
create table adaura_checkpoint.checkpoint_writes (
    thread_id text not null,
    checkpoint_ns text not null default '',
    checkpoint_id text not null,
    task_id text not null,
    idx integer not null,
    channel text not null,
    type text,
    blob bytea not null,
    task_path text not null default '',
    primary key (thread_id, checkpoint_ns, checkpoint_id, task_id, idx)
);
create index checkpoints_thread_id_idx on adaura_checkpoint.checkpoints (thread_id);
create index checkpoint_blobs_thread_id_idx on adaura_checkpoint.checkpoint_blobs (thread_id);
create index checkpoint_writes_thread_id_idx on adaura_checkpoint.checkpoint_writes (thread_id);
insert into adaura_checkpoint.checkpoint_migrations (v)
select generate_series(0, 9);

alter table adaura_checkpoint.checkpoint_migrations enable row level security;
alter table adaura_checkpoint.checkpoints enable row level security;
alter table adaura_checkpoint.checkpoint_blobs enable row level security;
alter table adaura_checkpoint.checkpoint_writes enable row level security;

grant usage on schema adaura_checkpoint to adaura_worker;
grant select on adaura_checkpoint.checkpoint_migrations to adaura_worker;
grant select, insert, update, delete on
    adaura_checkpoint.checkpoints,
    adaura_checkpoint.checkpoint_blobs,
    adaura_checkpoint.checkpoint_writes
    to adaura_worker;
create policy checkpoint_migrations_worker on adaura_checkpoint.checkpoint_migrations
    for select to adaura_worker using (true);
create policy checkpoints_worker on adaura_checkpoint.checkpoints to adaura_worker
    using (true) with check (true);
create policy checkpoint_blobs_worker on adaura_checkpoint.checkpoint_blobs to adaura_worker
    using (true) with check (true);
create policy checkpoint_writes_worker on adaura_checkpoint.checkpoint_writes to adaura_worker
    using (true) with check (true);
