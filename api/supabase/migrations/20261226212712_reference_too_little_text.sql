-- A page with almost no text is a recorded failure of its own (D57, FR-023), so the member is
-- asked for a more specific link. The list only grows: every stored row still satisfies it, and
-- a worker that does not know the new reason keeps working.

alter table adaura.reference_sites
    drop constraint reference_sites_failure_reason_check,
    add constraint reference_sites_failure_reason_check check (
        failure_reason in (
            'timeout', 'unreachable', 'blocked_address', 'robots_disallowed',
            'not_html', 'too_large', 'too_little_text', 'http_error'
        )
    );
