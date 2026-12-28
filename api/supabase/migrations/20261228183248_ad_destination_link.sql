-- The page an ad's button opens (FR-055), chosen with its picture and text and approved with
-- them (FR-077; D64).
--
-- It was kept in one browser only: a teammate could not see it, and an approval did not cover
-- it. Null means nobody has named a page yet. Approvals given before this change have no link
-- and stay valid. An ad cannot be published without one; the publishing step refuses it (P4).

alter table adaura.content_selections
    add column destination_url text
        check (char_length(destination_url) <= 2048
               and destination_url ~ '^https?://[^[:space:]]+$');

grant insert (destination_url), update (destination_url)
    on adaura.content_selections to adaura_api;

-- As in 20261208181619_content_review.sql, with the link: a member's change of it is a change
-- of the selection, and the triggers that follow an item never touch it.
create or replace function adaura.guard_content_selection() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
    v_role adaura.member_role;
    v_status text;
begin
    if current_user = 'adaura_worker' then
        raise exception 'a worker does not write the selection' using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and (new.id <> old.id or new.business_id <> old.business_id
                             or new.campaign_id <> old.campaign_id
                             or new.created_at <> old.created_at) then
        raise exception 'a selection''s identity cannot change' using errcode = '42501';
    end if;
    if current_user = 'adaura_api' then
        if v_actor is null then
            raise exception 'a selection needs an acting user' using errcode = 'AD005';
        end if;
        select m.role into v_role from adaura.memberships m
        where m.business_id = new.business_id and m.user_id = v_actor and m.state = 'active';
        if v_role is null or v_role not in ('owner', 'editor') then
            raise exception 'role not allowed to select content' using errcode = 'AD007';
        end if;
        select c.status::text into v_status from adaura.campaigns c
        where c.business_id = new.business_id and c.id = new.campaign_id;
        if v_status is null or v_status not in ('draft', 'review') then
            raise exception 'the campaign content is locked' using errcode = 'AD006';
        end if;
        if (new.visual_version_id is not null
            and (tg_op = 'INSERT' or new.visual_version_id is distinct from old.visual_version_id
                 or new.visual_item_id is distinct from old.visual_item_id)
            and not adaura.selectable(new.business_id, new.campaign_id, 'visual',
                                      new.visual_item_id, new.visual_version_id))
           or (new.copy_version_id is not null
               and (tg_op = 'INSERT' or new.copy_version_id is distinct from old.copy_version_id
                    or new.copy_item_id is distinct from old.copy_item_id)
               and not adaura.selectable(new.business_id, new.campaign_id, 'copy',
                                         new.copy_item_id, new.copy_version_id)) then
            raise exception 'only the shown version of a ready item in a delivered set'
                ' can be selected' using errcode = '23514';
        end if;
        new.updated_by := v_actor;
    elsif tg_op = 'INSERT' then
        raise exception 'a selection is started by a member' using errcode = '42501';
    else
        -- The trigger path: each side is unchanged, cleared, or moved to what its item shows.
        if not (new.visual_item_id is not distinct from old.visual_item_id
                and (new.visual_version_id is not distinct from old.visual_version_id
                     or exists (select 1 from adaura.creative_items i
                                where i.business_id = new.business_id
                                  and i.id = new.visual_item_id
                                  and i.current_version_id = new.visual_version_id))
                or new.visual_item_id is null)
           or not (new.copy_item_id is not distinct from old.copy_item_id
                   and (new.copy_version_id is not distinct from old.copy_version_id
                        or exists (select 1 from adaura.creative_items i
                                   where i.business_id = new.business_id
                                     and i.id = new.copy_item_id
                                     and i.current_version_id = new.copy_version_id))
                   or new.copy_item_id is null)
           or new.destination_url is distinct from old.destination_url then
            raise exception 'a selection follows its items and nothing else'
                using errcode = '42501';
        end if;
        new.updated_by := old.updated_by;
    end if;
    if tg_op = 'INSERT' then
        new.revision := 1;
        new.created_at := now();
    elsif (new.visual_item_id, new.visual_version_id, new.copy_item_id, new.copy_version_id,
           new.destination_url)
          is distinct from
          (old.visual_item_id, old.visual_version_id, old.copy_item_id, old.copy_version_id,
           old.destination_url) then
        new.revision := old.revision + 1;
    else
        new.revision := old.revision;
    end if;
    new.updated_at := now();
    return new;
end
$$;

-- What a G2 approval names, now with the page the ad opens. An ad without a link keeps the
-- recipe 'g2.v1'; with one it is 'g2.v2', the link last. Its twin is selection_fingerprint()
-- in adaura/domain/creative/selection.py.
create or replace function adaura.selection_fingerprint(p_business uuid, p_campaign uuid)
returns text
language sql stable set search_path = ''
as $$
    select case
        when s.visual_version_id is null or s.copy_version_id is null
             or vr.id is null or cr.id is null or p.id is null then null
        -- concat_ws leaves a null link out, so an ad without one keeps its earlier value.
        else encode(sha256(convert_to(concat_ws('|',
            case when s.destination_url is null then 'g2.v1' else 'g2.v2' end, p_campaign::text,
            s.visual_version_id::text, s.copy_version_id::text, vr.id::text, cr.id::text,
            p.id::text, s.destination_url), 'UTF8')), 'hex')
    end
    from adaura.content_selections s
    left join adaura.content_reviews vr
        on vr.business_id = s.business_id and vr.version_id = s.visual_version_id
       and vr.status = 'reviewed'
    left join adaura.content_reviews cr
        on cr.business_id = s.business_id and cr.version_id = s.copy_version_id
       and cr.status = 'reviewed'
    left join lateral (
        select l.id from (
            select pv.id from adaura.plan_versions pv
            where pv.business_id = s.business_id and pv.campaign_id = s.campaign_id
            order by pv.version desc limit 1) l
        where exists (
            select 1 from adaura.approvals a
            where a.business_id = s.business_id and a.campaign_id = s.campaign_id
              and a.gate = 'g1' and a.target_id = l.id and a.decision = 'approved'
              and a.superseded_at is null)
    ) p on true
    where s.business_id = p_business and s.campaign_id = p_campaign
$$;

-- A new link withdraws the approval, like a new picture or text.
drop trigger content_selections_withdraw on adaura.content_selections;
create trigger content_selections_withdraw after update on adaura.content_selections
    for each row when ((new.visual_version_id, new.copy_version_id, new.destination_url)
                       is distinct from
                       (old.visual_version_id, old.copy_version_id, old.destination_url))
    execute function adaura.withdraw_on_selection_change();
