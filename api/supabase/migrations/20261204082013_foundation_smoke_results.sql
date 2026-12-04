-- Roles are cluster-wide. Provision runtime login credentials separately per project.
do $$
begin
    if not exists (select from pg_roles where rolname = 'adaura_api') then
        create role adaura_api nologin;
    end if;
    if not exists (select from pg_roles where rolname = 'adaura_worker') then
        create role adaura_worker nologin;
    end if;
end
$$;

create schema adaura_internal;
revoke all on schema adaura_internal from public;

-- Operational receipts carry no merchant data. Only the worker can record and read them.
create table adaura_internal.smoke_results (
    operation_id uuid primary key,
    completed_at timestamptz not null default now()
);

alter table adaura_internal.smoke_results enable row level security;
grant usage on schema adaura_internal to adaura_worker;
grant select, insert (operation_id) on adaura_internal.smoke_results to adaura_worker;
create policy worker_reads_receipts on adaura_internal.smoke_results
    for select to adaura_worker using (true);
create policy worker_records_receipts on adaura_internal.smoke_results
    for insert to adaura_worker with check (true);
