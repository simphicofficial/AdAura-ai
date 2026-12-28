-- What a campaign's brief asks of its plan: audience, dates and budget (FR-025, FR-079; D63).
--
-- They were kept in one browser only, so a teammate, or the same member on another computer,
-- did not see them. Every column is optional. They guide the next plan draft; an approved plan
-- has its own dates and budget (adaura.plan_versions), so changing them withdraws nothing.

alter table adaura.campaigns
    add column audience text check (char_length(audience) <= 500),
    add column starts_on date check (starts_on between date '2020-01-01' and date '2100-12-31'),
    add column days smallint check (days between 1 and 90),
    add column budget_minor bigint check (budget_minor between 1 and 1000000000000),
    add column budget_kind text check (budget_kind in ('daily', 'lifetime')),
    add column currency text check (currency ~ '^[A-Z]{3}$'),
    -- Set below, never by a caller: when one of the six last changed. A plan made later has
    -- newer dates and budget than the brief.
    add column wishes_saved_at timestamptz,
    add constraint campaigns_budget_whole
        check (num_nonnulls(budget_minor, budget_kind, currency) in (0, 3));

create function adaura.stamp_campaign_wishes() returns trigger
language plpgsql set search_path = ''
as $$
begin
    if tg_op = 'INSERT' then
        new.wishes_saved_at := case when num_nonnulls(
            new.audience, new.starts_on, new.days, new.budget_minor) > 0 then now() end;
    elsif (new.audience, new.starts_on, new.days, new.budget_minor, new.budget_kind, new.currency)
          is distinct from
          (old.audience, old.starts_on, old.days, old.budget_minor, old.budget_kind, old.currency)
    then
        new.wishes_saved_at := now();
    else
        new.wishes_saved_at := old.wishes_saved_at;
    end if;
    return new;
end
$$;

create trigger campaigns_stamp_wishes before insert or update on adaura.campaigns
    for each row execute function adaura.stamp_campaign_wishes();

revoke execute on function adaura.stamp_campaign_wishes() from public;

grant insert (audience, starts_on, days, budget_minor, budget_kind, currency)
    on adaura.campaigns to adaura_api;
grant update (audience, starts_on, days, budget_minor, budget_kind, currency)
    on adaura.campaigns to adaura_api;
