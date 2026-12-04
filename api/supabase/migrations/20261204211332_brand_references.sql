-- P2a competitor references (FR-021 to FR-023): up to three public websites per business and
-- the sanitized text retrieved from them. Retrieval runs on the batch pool; a failure is a
-- recorded outcome, never a blocker. Text only for now: embeddings arrive with generation (D16).

create type adaura.reference_status as enum ('pending', 'ready', 'failed');

create table adaura.reference_sites (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    url text not null check (length(url) <= 2048 and url ~ '^https?://'),
    position smallint not null check (position between 1 and 3),
    status adaura.reference_status not null default 'pending',
    failure_reason text check (
        failure_reason in (
            'timeout', 'unreachable', 'blocked_address', 'robots_disallowed',
            'not_html', 'too_large', 'http_error'
        )
    ),
    last_job_id uuid,
    retrieved_at timestamptz,
    created_by uuid,
    created_at timestamptz not null default now(),
    removed_at timestamptz,
    revision bigint not null default 1,
    unique (business_id, id),
    check (failure_reason is null or status = 'failed'),
    foreign key (business_id, created_by) references adaura.memberships (business_id, user_id),
    foreign key (business_id, last_job_id) references adaura.jobs (business_id, id)
);

-- At most three current references per business, one per URL (FR-021). Removed rows stay
-- so earlier documents keep their source.
create unique index reference_sites_current_position
    on adaura.reference_sites (business_id, position) where removed_at is null;
create unique index reference_sites_current_url
    on adaura.reference_sites (business_id, url) where removed_at is null;

-- Append-only: every successful retrieval adds a document.
create table adaura.reference_documents (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    reference_site_id uuid not null,
    source_url text not null check (length(source_url) <= 2048),
    title text check (length(title) <= 300),
    body_text text not null check (length(body_text) <= 20000),
    content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
    fetcher_version text not null check (fetcher_version <> ''),
    captured_at timestamptz not null default now(),
    unique (business_id, id),
    foreign key (business_id, reference_site_id) references adaura.reference_sites (business_id, id)
);
create index reference_documents_latest
    on adaura.reference_documents (business_id, reference_site_id, captured_at desc);

create trigger reference_sites_revision before update on adaura.reference_sites
    for each row execute function adaura.bump_revision();

alter table adaura.reference_sites enable row level security;
alter table adaura.reference_documents enable row level security;

-- The API manages the set; the batch worker records retrieval outcomes only.
grant select, insert, update on adaura.reference_sites to adaura_api;
grant select on adaura.reference_sites to adaura_worker;
grant update (status, failure_reason, retrieved_at, last_job_id) on adaura.reference_sites
    to adaura_worker;
create policy reference_site_in_context on adaura.reference_sites to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant select on adaura.reference_documents to adaura_api;
grant select, insert on adaura.reference_documents to adaura_worker;
create policy reference_document_api_read on adaura.reference_documents for select
    to adaura_api using (business_id = (select adaura.current_business_id()));
create policy reference_document_worker on adaura.reference_documents to adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));
