-- adaura.bump_revision() also stamps updated_at, which reference_sites lacked.
alter table adaura.reference_sites add column updated_at timestamptz not null default now();
