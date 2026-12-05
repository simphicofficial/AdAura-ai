-- A dead-lettered outbox row is final: a late or repeated failure report for it (a relay that
-- raced the dead-lettering, an operator retry) must not write a second dead letter or move
-- its backoff. Found by the platform cloud test.
create or replace function adaura.outbox_send_failed(p_id uuid, p_reason text, p_detail text default null)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
    row_ adaura.outbox;
    give_up boolean;
begin
    select * into row_ from adaura.outbox
    where id = p_id and dispatched_at is null and dead_lettered_at is null
    for update;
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

revoke execute on function adaura.outbox_send_failed(uuid, text, text) from public;
grant execute on function adaura.outbox_send_failed(uuid, text, text) to adaura_worker;
