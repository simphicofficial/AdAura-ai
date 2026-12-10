-- P3.4 review, selection and content approval, G2 (FR-048, FR-064, FR-069–077; D42, D44).
--
-- Every shown version of an ad item gets a review: a score from 1 to 10, a reason and
-- exactly one recommendation. A campaign selects one visual and one text. An Owner or Editor
-- approves exactly that pair (G2). G2 is a database gate: the approval row is checked here
-- and no workflow thread waits for it.
--
-- What must stay true:
--   1. A standing G2 always names what is selected now: its fingerprint equals
--      adaura.selection_fingerprint(). Every change to an input of that fingerprint
--      withdraws the approval in the same transaction, by trigger, so no route or worker
--      can forget it.
--   2. A campaign at stage 'content_approved' always has a standing G2.
--   * Only a person approves. The worker has no insert grant on approvals, and the guard
--     needs an acting Owner or Editor.
--   * A review is written by the worker, once. A score is advice and is never read to
--     approve anything (LI-5).
--   * Lock order everywhere: campaign -> set -> item -> selection -> approval.
--
-- adaura.selection_fingerprint() has a twin in Python (domain/creative/selection.py). They
-- must give the same value; tests/integration/review_desk.py (Desk.sound) compares them. Change
-- both together, and the recipe name 'g2.v1' with them.

-- 1. Reviews -----------------------------------------------------------------------------

create table adaura.content_reviews (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    campaign_id uuid not null,
    version_id uuid not null,
    -- 1 for the first review of a version; a retry or "review again" adds the next. At most 5.
    number smallint not null check (number between 1 and 5),
    status text not null default 'pending' check (status in (
        'pending', 'reviewed', 'review_failed', 'skipped')),
    job_id uuid not null,
    -- The member who asked for this review. Null when the worker or the scheduler queued it.
    requested_by uuid,
    -- The review this one was computed from without a model call (a crop, an overlay or a
    -- restored version of a picture that was already reviewed).
    reused_from uuid,
    score smallint check (score between 1 and 10),
    explanation text check (char_length(explanation) between 1 and 280),
    recommendation_kind text check (recommendation_kind in ('instruct', 'regenerate', 'rewrite')),
    recommendation_text text check (char_length(recommendation_text) between 1 and 200),
    criteria jsonb check (jsonb_typeof(criteria) = 'object'),
    brand_findings jsonb check (jsonb_typeof(brand_findings) = 'object'),
    channel_findings jsonb check (jsonb_typeof(channel_findings) = 'object'),
    policy_flags jsonb check (
        jsonb_typeof(policy_flags) = 'array' and jsonb_array_length(policy_flags) <= 5),
    policy_checklist text check (policy_checklist ~ '^[a-z0-9_.]{1,40}$'),
    -- What the version was reviewed against. Set by the database from the version's set.
    plan_version_id uuid not null,
    brand_version integer not null,
    model text check (char_length(model) <= 120),
    prompt_version text check (char_length(prompt_version) <= 40),
    failure_code text check (failure_code ~ '^[a-z_]{1,64}$'),
    -- When the scheduler may queue the next review of this version. Null: only a member may.
    retry_at timestamptz,
    created_at timestamptz not null default now(),
    finished_at timestamptz,
    unique (business_id, id),
    unique (business_id, version_id, number),
    unique (business_id, job_id),
    foreign key (business_id, campaign_id) references adaura.campaigns (business_id, id),
    foreign key (business_id, version_id) references adaura.creative_versions (business_id, id),
    foreign key (business_id, job_id) references adaura.jobs (business_id, id),
    foreign key (business_id, reused_from) references adaura.content_reviews (business_id, id),
    foreign key (business_id, plan_version_id) references adaura.plan_versions (business_id, id),
    check ((status = 'pending') = (finished_at is null)),
    check ((status = 'review_failed') = (failure_code is not null)),
    check (retry_at is null or status = 'review_failed'),
    -- A finished review has a score, a reason and exactly one recommendation: two plain
    -- columns, so a second recommendation cannot exist (FR-075). Any other status has none.
    check ((status = 'reviewed') = (score is not null)),
    check ((status = 'reviewed') = (
        explanation is not null and recommendation_kind is not null
        and recommendation_text is not null and criteria is not null
        and brand_findings is not null and channel_findings is not null
        and policy_flags is not null and policy_checklist is not null)),
    check (status = 'reviewed' or (
        explanation is null and recommendation_kind is null and recommendation_text is null))
);
-- One review of a version is in force or under way at a time. Failed and skipped ones stay
-- as history. This index also makes "the review of this version" one lookup.
create unique index content_reviews_one_current
    on adaura.content_reviews (business_id, version_id) where status in ('pending', 'reviewed');
create index content_reviews_by_campaign
    on adaura.content_reviews (business_id, campaign_id, created_at desc);
-- The scheduler's question: which failed reviews may be tried again now?
create index content_reviews_due
    on adaura.content_reviews (retry_at) where status = 'review_failed' and retry_at is not null;

-- A review is queued as 'pending' for a version of this campaign, by the worker (no acting
-- user) or by an Owner or Editor. Its number, and the plan and brand version it is judged
-- against, come from the database. Errors: AD007 role, 23514 wrong version or a sixth review.
create function adaura.guard_content_review_insert() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
    v_role adaura.member_role;
    v_set adaura.generation_sets;
    v_last smallint;
begin
    if v_actor is not null then
        select m.role into v_role from adaura.memberships m
        where m.business_id = new.business_id and m.user_id = v_actor and m.state = 'active';
        if v_role is null or v_role not in ('owner', 'editor') then
            raise exception 'role not allowed to ask for a review' using errcode = 'AD007';
        end if;
    end if;
    select s.* into v_set
    from adaura.creative_versions v
    join adaura.creative_items i on i.business_id = v.business_id and i.id = v.item_id
    join adaura.generation_sets s on s.business_id = i.business_id and s.id = i.set_id
    where v.business_id = new.business_id and v.id = new.version_id;
    if v_set.id is null or v_set.campaign_id <> new.campaign_id then
        raise exception 'a review needs a version of this campaign' using errcode = '23514';
    end if;
    select coalesce(max(r.number), 0) into v_last from adaura.content_reviews r
    where r.business_id = new.business_id and r.version_id = new.version_id;
    if v_last >= 5 then
        raise exception 'a version is reviewed at most five times' using errcode = '23514';
    end if;
    new.number := v_last + 1;
    new.status := 'pending';
    new.requested_by := v_actor;
    new.plan_version_id := v_set.plan_version_id;
    new.brand_version := v_set.brand_version;
    new.reused_from := null;
    new.score := null;
    new.explanation := null;
    new.recommendation_kind := null;
    new.recommendation_text := null;
    new.criteria := null;
    new.brand_findings := null;
    new.channel_findings := null;
    new.policy_flags := null;
    new.policy_checklist := null;
    new.model := null;
    new.prompt_version := null;
    new.failure_code := null;
    new.retry_at := null;
    new.created_at := now();
    new.finished_at := null;
    return new;
end
$$;

create trigger content_reviews_guard_insert before insert on adaura.content_reviews
    for each row execute function adaura.guard_content_review_insert();

-- The only move: the worker ends a pending review, once. A finished review never changes,
-- which is what lets an approval name it.
create function adaura.guard_content_review_update() returns trigger
language plpgsql set search_path = ''
as $$
begin
    if new.id <> old.id or new.business_id <> old.business_id
       or new.campaign_id <> old.campaign_id or new.version_id <> old.version_id
       or new.number <> old.number or new.job_id <> old.job_id
       or new.requested_by is distinct from old.requested_by
       or new.plan_version_id <> old.plan_version_id or new.brand_version <> old.brand_version
       or new.created_at <> old.created_at then
        raise exception 'a review''s identity cannot change' using errcode = '42501';
    end if;
    if adaura.current_user_id() is not null or old.status <> 'pending'
       or new.status = 'pending' then
        raise exception 'only the worker ends a pending review, once' using errcode = '42501';
    end if;
    new.finished_at := now();
    return new;
end
$$;

create trigger content_reviews_guard_update before update on adaura.content_reviews
    for each row execute function adaura.guard_content_review_update();

-- 2. An accepted recommendation is an item operation that names its review.
alter table adaura.item_operations
    add column review_id uuid,
    add constraint item_operations_review
        foreign key (business_id, review_id) references adaura.content_reviews (business_id, id),
    add constraint item_operations_review_action
        check ((action = 'recommendation') = (review_id is not null));
grant insert (review_id) on adaura.item_operations to adaura_api;

-- An accepted recommendation starts from the version that was reviewed: the operation names
-- the finished review of exactly the version it replaces. (Runs after
-- item_operations_guard_insert, which checked the item, the set and the role.)
create function adaura.guard_item_operation_review() returns trigger
language plpgsql set search_path = ''
as $$
begin
    if not exists (
        select 1 from adaura.content_reviews r
        where r.business_id = new.business_id and r.id = new.review_id
          and r.campaign_id = new.campaign_id and r.version_id = new.base_version_id
          and r.status = 'reviewed') then
        raise exception 'an accepted recommendation names the finished review of the version'
            ' shown' using errcode = '23514';
    end if;
    return new;
end
$$;

create trigger item_operations_guard_review before insert on adaura.item_operations
    for each row when (new.review_id is not null)
    execute function adaura.guard_item_operation_review();

-- 3. Decisions on a recommendation (FR-076) --------------------------------------------

create table adaura.recommendation_decisions (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    campaign_id uuid not null,
    review_id uuid not null,
    decision text not null check (decision in ('accepted', 'rejected')),
    -- The paid action an acceptance started. A rejection changes nothing and has none.
    operation_id uuid,
    decided_by uuid not null,
    decided_at timestamptz not null default now(),
    -- Set by the worker when the accepted action failed, so the member can decide again.
    voided_at timestamptz,
    unique (business_id, id),
    foreign key (business_id, campaign_id) references adaura.campaigns (business_id, id),
    foreign key (business_id, review_id) references adaura.content_reviews (business_id, id),
    foreign key (business_id, operation_id) references adaura.item_operations (business_id, id),
    foreign key (business_id, decided_by) references adaura.memberships (business_id, user_id),
    check ((decision = 'accepted') = (operation_id is not null)),
    check (voided_at is null or decision = 'accepted')
);
create unique index recommendation_decisions_one_standing
    on adaura.recommendation_decisions (business_id, review_id) where voided_at is null;
create index recommendation_decisions_by_operation
    on adaura.recommendation_decisions (business_id, operation_id) where operation_id is not null;

-- A decision is made by an Owner or Editor on a finished review of the version its item
-- still shows. An acceptance names the operation that was started for exactly this review.
-- Errors: AD005 no acting user, AD006 the review is not of what is shown, AD007 role.
create function adaura.guard_recommendation_decision_insert() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
    v_role adaura.member_role;
    v_review adaura.content_reviews;
    v_shown uuid;
    v_operation adaura.item_operations;
begin
    if v_actor is null then
        raise exception 'a decision needs an acting user' using errcode = 'AD005';
    end if;
    select m.role into v_role from adaura.memberships m
    where m.business_id = new.business_id and m.user_id = v_actor and m.state = 'active';
    if v_role is null or v_role not in ('owner', 'editor') then
        raise exception 'role not allowed to decide on a recommendation' using errcode = 'AD007';
    end if;
    select * into v_review from adaura.content_reviews r
    where r.business_id = new.business_id and r.id = new.review_id;
    if v_review.id is null or v_review.campaign_id <> new.campaign_id
       or v_review.status <> 'reviewed' then
        raise exception 'a decision needs a finished review' using errcode = 'AD006';
    end if;
    if new.decision = 'accepted' then
        -- The operation was inserted a moment ago in this transaction, from the version the
        -- item showed, so the item is not compared again here: it is locked by the caller.
        select * into v_operation from adaura.item_operations o
        where o.business_id = new.business_id and o.id = new.operation_id;
        if v_operation.id is null or v_operation.review_id is distinct from new.review_id
           or v_operation.base_version_id <> v_review.version_id
           or v_operation.requested_by <> v_actor then
            raise exception 'an acceptance names the action started for this review'
                using errcode = '23514';
        end if;
    else
        select i.current_version_id into v_shown
        from adaura.creative_versions v
        join adaura.creative_items i on i.business_id = v.business_id and i.id = v.item_id
        where v.business_id = new.business_id and v.id = v_review.version_id;
        if v_shown is distinct from v_review.version_id then
            raise exception 'the review is not of the version shown' using errcode = 'AD006';
        end if;
    end if;
    new.decided_by := v_actor;
    new.decided_at := now();
    new.voided_at := null;
    return new;
end
$$;

create trigger recommendation_decisions_guard_insert before insert
    on adaura.recommendation_decisions
    for each row execute function adaura.guard_recommendation_decision_insert();

-- The only move: an acceptance whose action failed is voided, once, in the worker's
-- transaction (by the trigger below; no role has an update grant on this table).
create function adaura.guard_recommendation_decision_update() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_status text;
begin
    if adaura.current_user_id() is not null or old.voided_at is not null
       or new.voided_at is null or old.decision <> 'accepted'
       or (to_jsonb(new) - 'voided_at') <> (to_jsonb(old) - 'voided_at') then
        raise exception 'only the worker voids an acceptance, once' using errcode = '42501';
    end if;
    select o.status into v_status from adaura.item_operations o
    where o.business_id = old.business_id and o.id = old.operation_id;
    if v_status is distinct from 'failed' then
        raise exception 'only a failed action voids its acceptance' using errcode = '23514';
    end if;
    new.voided_at := now();
    return new;
end
$$;

create trigger recommendation_decisions_guard_update before update
    on adaura.recommendation_decisions
    for each row execute function adaura.guard_recommendation_decision_update();

-- An accepted action that failed charged nothing and changed nothing, so its acceptance is
-- voided and the member may decide again (FR-076). A trigger, so no path that fails an
-- operation (the worker, the reconciler) can forget it.
create function adaura.void_failed_acceptance() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    update adaura.recommendation_decisions set voided_at = now()
    where business_id = new.business_id and operation_id = new.id and voided_at is null;
    return null;
end
$$;

create trigger item_operations_void_acceptance after update of status on adaura.item_operations
    for each row when (new.status = 'failed' and old.status <> 'failed'
                       and new.review_id is not null)
    execute function adaura.void_failed_acceptance();

-- 4. The selection -----------------------------------------------------------------------

create table adaura.content_selections (
    id uuid primary key default gen_random_uuid(),
    business_id uuid not null references adaura.businesses (id),
    campaign_id uuid not null,
    visual_item_id uuid,
    visual_version_id uuid,
    copy_item_id uuid,
    copy_version_id uuid,
    -- Rises with every real change. A G2 decision names the revision the member saw.
    revision integer not null default 1 check (revision > 0),
    updated_by uuid,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (business_id, id),
    unique (business_id, campaign_id),
    foreign key (business_id, campaign_id) references adaura.campaigns (business_id, id),
    foreign key (business_id, visual_item_id) references adaura.creative_items (business_id, id),
    foreign key (business_id, visual_version_id)
        references adaura.creative_versions (business_id, id),
    foreign key (business_id, copy_item_id) references adaura.creative_items (business_id, id),
    foreign key (business_id, copy_version_id)
        references adaura.creative_versions (business_id, id),
    check ((visual_item_id is null) = (visual_version_id is null)),
    check ((copy_item_id is null) = (copy_version_id is null))
);
-- "Is this item selected?", asked by the trigger that follows an item and by set detail.
create index content_selections_by_visual
    on adaura.content_selections (business_id, visual_item_id) where visual_item_id is not null;
create index content_selections_by_copy
    on adaura.content_selections (business_id, copy_item_id) where copy_item_id is not null;

-- Whether a side may name this item and version: the item is ready, of the right kind,
-- shows that version, and its set belongs to the campaign and is delivered.
create function adaura.selectable(p_business uuid, p_campaign uuid, p_kind text, p_item uuid,
                                  p_version uuid) returns boolean
language sql stable set search_path = ''
as $$
    select exists (
        select 1 from adaura.creative_items i
        join adaura.generation_sets s on s.business_id = i.business_id and s.id = i.set_id
        where i.business_id = p_business and i.id = p_item and i.kind = p_kind
          and i.status = 'ready' and i.current_version_id = p_version
          and s.campaign_id = p_campaign and s.status in ('complete', 'partial'))
$$;

-- Three writers, told apart by the role the statement runs as:
--   * adaura_api: an Owner or Editor picks versions. Every side they set must be selectable.
--   * the owner of the two triggers below (security definer): a side follows its item to the
--     version the item shows now, or is cleared. Nothing else.
--   * adaura_worker: never. A worker changes an item; the trigger changes the selection.
-- Inside a security definer function current_user is that function's owner, so the two
-- runtime roles are named here and everything else is the trigger path.
-- Errors: AD005 no acting user, AD006 content locked, AD007 role, 23514 not selectable.
create function adaura.guard_content_selection() returns trigger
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
                   or new.copy_item_id is null) then
            raise exception 'a selection follows its items and nothing else'
                using errcode = '42501';
        end if;
        new.updated_by := old.updated_by;
    end if;
    if tg_op = 'INSERT' then
        new.revision := 1;
        new.created_at := now();
    elsif (new.visual_item_id, new.visual_version_id, new.copy_item_id, new.copy_version_id)
          is distinct from
          (old.visual_item_id, old.visual_version_id, old.copy_item_id, old.copy_version_id) then
        new.revision := old.revision + 1;
    else
        new.revision := old.revision;
    end if;
    new.updated_at := now();
    return new;
end
$$;

create trigger content_selections_guard before insert or update on adaura.content_selections
    for each row execute function adaura.guard_content_selection();

-- 5. The fingerprint and the withdrawal --------------------------------------------------

-- What a G2 approval names: the campaign, both selected versions, the finished review of
-- each and the latest plan while its G1 stands. Null while any part is missing, so nothing
-- incomplete can be approved. Recipe 'g2.v1'; its twin is selection_fingerprint() in
-- adaura/domain/creative/selection.py.
create function adaura.selection_fingerprint(p_business uuid, p_campaign uuid) returns text
language sql stable set search_path = ''
as $$
    select case
        when s.visual_version_id is null or s.copy_version_id is null
             or vr.id is null or cr.id is null or p.id is null then null
        else encode(sha256(convert_to(concat_ws('|', 'g2.v1', p_campaign::text,
            s.visual_version_id::text, s.copy_version_id::text, vr.id::text, cr.id::text,
            p.id::text), 'UTF8')), 'hex')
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

-- Withdraw the standing G2 of a campaign, if there is one, and record why. Internal: only
-- the triggers below call it. The stage is moved by the approvals trigger further down.
create function adaura.withdraw_content_approval(p_business uuid, p_campaign uuid,
                                                 p_reason text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
    v_approval uuid;
    v_actor uuid := adaura.current_user_id();
    v_role adaura.member_role;
begin
    update adaura.approvals set superseded_at = now()
    where business_id = p_business and campaign_id = p_campaign and gate = 'g2'
      and decision = 'approved' and superseded_at is null
    returning id into v_approval;
    if v_approval is null then
        return false;
    end if;
    if v_actor is not null then
        select m.role into v_role from adaura.memberships m
        where m.business_id = p_business and m.user_id = v_actor and m.state = 'active';
    end if;
    -- In a worker's transaction there is no acting user: this row is the record of what
    -- caused the withdrawal.
    insert into adaura.audit_log (business_id, actor_user_id, actor_role, action, target_type,
                                  target_id, details)
    values (p_business, case when v_role is null then null else v_actor end, v_role,
            'content.approval_withdrawn', 'campaign', p_campaign::text,
            jsonb_build_object('approval_id', v_approval, 'gate', 'g2', 'reason',
                case when p_reason in ('item_changed', 'selection_changed', 'set_stale',
                                       'new_plan') then p_reason else 'selection_changed' end));
    return true;
end
$$;

-- Invariant 2 at its source: whoever withdraws a G2 approval, by whatever path, a campaign
-- that stood at 'content_approved' goes back to review in the same statement.
create function adaura.reopen_content_review() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    update adaura.campaigns set stage = 'content_review'
    where business_id = new.business_id and id = new.campaign_id
      and stage = 'content_approved';
    return null;
end
$$;

create trigger approvals_reopen_content after update of superseded_at on adaura.approvals
    for each row when (old.gate = 'g2' and old.decision = 'approved'
                       and old.superseded_at is null and new.superseded_at is not null)
    execute function adaura.reopen_content_review();

-- Invariant 2 from the other side: a campaign reaches 'content_approved' only while a G2
-- stands (at the decision, or when a set closes under a standing approval).
create function adaura.guard_content_approved_stage() returns trigger
language plpgsql set search_path = ''
as $$
begin
    if not exists (
        select 1 from adaura.approvals a
        where a.business_id = new.business_id and a.campaign_id = new.id and a.gate = 'g2'
          and a.decision = 'approved' and a.superseded_at is null) then
        raise exception 'content is approved only while a G2 approval stands'
            using errcode = 'AD006';
    end if;
    return new;
end
$$;

create trigger campaigns_guard_content_approved before update of stage on adaura.campaigns
    for each row when (new.stage = 'content_approved' and old.stage is distinct from new.stage)
    execute function adaura.guard_content_approved_stage();

-- Any real change of the selection withdraws G2. The reason is a transaction-local hint set
-- by the two triggers below; a member's own change needs none. A wrong hint can only
-- mislabel an audit row, never keep an approval standing.
create function adaura.withdraw_on_selection_change() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    perform adaura.withdraw_content_approval(
        new.business_id, new.campaign_id,
        coalesce(nullif(current_setting('adaura.withdraw_reason', true), ''),
                 'selection_changed'));
    return null;
end
$$;

create trigger content_selections_withdraw after update on adaura.content_selections
    for each row when ((new.visual_version_id, new.copy_version_id)
                       is distinct from (old.visual_version_id, old.copy_version_id))
    execute function adaura.withdraw_on_selection_change();

-- A selected item shows a new version: the selection moves to it (and G2 is withdrawn by
-- the trigger above). An unselected item's change touches nothing.
create function adaura.selection_follows_item() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    perform set_config('adaura.withdraw_reason', 'item_changed', true);
    update adaura.content_selections
    set visual_version_id = case when visual_item_id = new.id then new.current_version_id
                                 else visual_version_id end,
        copy_version_id = case when copy_item_id = new.id then new.current_version_id
                               else copy_version_id end
    where business_id = new.business_id and (visual_item_id = new.id or copy_item_id = new.id);
    perform set_config('adaura.withdraw_reason', '', true);
    return null;
end
$$;

create trigger creative_items_selection_follows after update of current_version_id
    on adaura.creative_items
    for each row when (new.current_version_id is distinct from old.current_version_id
                       and new.current_version_id is not null)
    execute function adaura.selection_follows_item();

-- A set becomes stale: the sides it held are cleared (and G2 is withdrawn).
create function adaura.selection_leaves_stale_set() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    perform set_config('adaura.withdraw_reason', 'set_stale', true);
    update adaura.content_selections c
    set visual_item_id = case when v.id is null then c.visual_item_id end,
        visual_version_id = case when v.id is null then c.visual_version_id end,
        copy_item_id = case when t.id is null then c.copy_item_id end,
        copy_version_id = case when t.id is null then c.copy_version_id end
    from adaura.content_selections s
    left join adaura.creative_items v
        on v.business_id = s.business_id and v.id = s.visual_item_id and v.set_id = new.id
    left join adaura.creative_items t
        on t.business_id = s.business_id and t.id = s.copy_item_id and t.set_id = new.id
    where c.id = s.id and s.business_id = new.business_id and s.campaign_id = new.campaign_id
      and (v.id is not null or t.id is not null);
    perform set_config('adaura.withdraw_reason', '', true);
    return null;
end
$$;

create trigger generation_sets_selection_leaves after update of status on adaura.generation_sets
    for each row when (new.status = 'stale' and old.status <> 'stale')
    execute function adaura.selection_leaves_stale_set();

-- A new plan version withdraws G1 (as before) and G2: the content was made for another plan.
create or replace function adaura.supersede_on_new_plan() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    update adaura.approvals set superseded_at = now()
    where business_id = new.business_id and campaign_id = new.campaign_id
      and gate = 'g1' and superseded_at is null;
    perform adaura.withdraw_content_approval(new.business_id, new.campaign_id, 'new_plan');
    return new;
end
$$;

-- 6. The G2 decision -----------------------------------------------------------------------

-- Decisions: the actor and role come from the transaction context and the role must be
-- allowed for the gate. G1 names the latest plan version while the campaign waits at plan
-- review. G2 names the selection and its revision while the campaign waits at content
-- review; an approval also needs the fingerprint of what is selected now, which exists only
-- when both sides are selected and reviewed and G1 stands, and no action may be running on
-- either selected item. Errors: AD006 stale or not ready, AD007 role not allowed.
create or replace function adaura.guard_approval() returns trigger
language plpgsql set search_path = ''
as $$
declare
    v_actor uuid := adaura.current_user_id();
    v_role adaura.member_role;
    v_latest adaura.plan_versions;
    v_stage text;
    v_selection adaura.content_selections;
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
    if new.gate not in ('g1', 'g2') then
        raise exception 'gate not available' using errcode = 'AD006';
    end if;
    select c.stage into v_stage from adaura.campaigns c
    where c.business_id = new.business_id and c.id = new.campaign_id for update;
    if new.gate = 'g1' then
        select * into v_latest from adaura.plan_versions p
        where p.business_id = new.business_id and p.campaign_id = new.campaign_id
        order by p.version desc limit 1;
        if v_stage is distinct from 'plan_review' or v_latest.id is null
           or v_latest.id <> new.target_id or v_latest.version <> new.target_version
           or v_latest.fingerprint <> new.fingerprint then
            raise exception 'decision targets a stale plan' using errcode = 'AD006';
        end if;
    else
        select * into v_selection from adaura.content_selections s
        where s.business_id = new.business_id and s.campaign_id = new.campaign_id for update;
        if v_stage is distinct from 'content_review' or v_selection.id is null
           or v_selection.id <> new.target_id or v_selection.revision <> new.target_version then
            raise exception 'decision targets a stale selection' using errcode = 'AD006';
        end if;
        -- Either decision names a complete, reviewed pair: without one there is no
        -- fingerprint, and nothing to approve or to reject.
        if adaura.selection_fingerprint(new.business_id, new.campaign_id)
               is distinct from new.fingerprint then
            raise exception 'decision targets a stale selection' using errcode = 'AD006';
        end if;
        if new.decision = 'approved' then
            if not adaura.selectable(new.business_id, new.campaign_id, 'visual',
                                        v_selection.visual_item_id,
                                        v_selection.visual_version_id)
               or not adaura.selectable(new.business_id, new.campaign_id, 'copy',
                                        v_selection.copy_item_id, v_selection.copy_version_id)
               or exists (
                   select 1 from adaura.item_operations o
                   where o.business_id = new.business_id and o.status = 'running'
                     and o.item_id in (v_selection.visual_item_id, v_selection.copy_item_id))
               or exists (
                   select 1 from adaura.generation_sets g
                   where g.business_id = new.business_id and g.campaign_id = new.campaign_id
                     and g.status = 'running') then
                raise exception 'the selection is not ready for approval' using errcode = 'AD006';
            end if;
        end if;
    end if;
    new.decided_by := v_actor;
    new.role_at_decision := v_role;
    new.decided_at := now();
    new.superseded_at := null;
    return new;
end
$$;

-- 7. What the scheduler asks, across businesses (worker only) ----------------------------

-- Pending reviews whose job failed for good without ending them. (A job that succeeds
-- ends its review in the same transaction.)
create function adaura.stuck_reviews(p_limit integer)
returns table (business_id uuid, review_id uuid)
language sql security definer set search_path = ''
as $$
    select r.business_id, r.id
    from adaura.content_reviews r
    join adaura.jobs j on j.business_id = r.business_id and j.id = r.job_id
    where r.status = 'pending' and j.status = 'failed'
    order by r.created_at
    limit least(greatest(p_limit, 1), 500)
$$;

-- Versions that should have a review queued now: shown by a ready item of a delivered set
-- that can be reviewed (it has a visual and a text) or that is selected, with either no
-- review at all, or a last review that failed and whose retry time has passed. Never a
-- sixth review, and never while one is pending or done. Only campaigns that wait at
-- content review are looked at, so finished campaigns cost the scan nothing. A removed
-- business is skipped: nothing is spent on content nobody can approve.
create function adaura.reviews_to_queue(p_limit integer)
returns table (business_id uuid, campaign_id uuid, version_id uuid)
language sql security definer set search_path = ''
as $$
    select i.business_id, s.campaign_id, i.current_version_id
    from adaura.creative_items i
    join adaura.generation_sets s on s.business_id = i.business_id and s.id = i.set_id
    join adaura.campaigns c on c.business_id = s.business_id and c.id = s.campaign_id
        and c.stage = 'content_review' and c.status in ('draft', 'review')
    join adaura.businesses b on b.id = i.business_id and b.deleted_at is null
    left join lateral (
        select r.status, r.number, r.retry_at from adaura.content_reviews r
        where r.business_id = i.business_id and r.version_id = i.current_version_id
        order by r.number desc limit 1
    ) last on true
    where i.status = 'ready' and s.status in ('complete', 'partial')
      and (last.status is null
           or (last.status = 'review_failed' and last.number < 5
               and last.retry_at is not null and last.retry_at <= now()))
      and ((exists (select 1 from adaura.creative_items v
                    where v.business_id = s.business_id and v.set_id = s.id
                      and v.kind = 'visual' and v.status = 'ready')
            and exists (select 1 from adaura.creative_items t
                        where t.business_id = s.business_id and t.set_id = s.id
                          and t.kind = 'copy' and t.status = 'ready'))
           or exists (select 1 from adaura.content_selections x
                      where x.business_id = i.business_id
                        and i.id in (x.visual_item_id, x.copy_item_id)))
    order by s.created_at, i.kind, i.slot
    limit least(greatest(p_limit, 1), 500)
$$;

-- 8. Access --------------------------------------------------------------------------------

alter table adaura.content_reviews enable row level security;
alter table adaura.recommendation_decisions enable row level security;
alter table adaura.content_selections enable row level security;

grant select on adaura.content_reviews, adaura.recommendation_decisions,
    adaura.content_selections to adaura_api, adaura_worker;

-- A review is queued by a member or by the worker; only the worker ends it.
grant insert (id, business_id, campaign_id, version_id, job_id)
    on adaura.content_reviews to adaura_api, adaura_worker;
grant update (status, reused_from, score, explanation, recommendation_kind,
              recommendation_text, criteria, brand_findings, channel_findings, policy_flags,
              policy_checklist, model, prompt_version, failure_code, retry_at)
    on adaura.content_reviews to adaura_worker;
create policy content_reviews_in_context on adaura.content_reviews to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

grant insert (id, business_id, campaign_id, review_id, decision, operation_id)
    on adaura.recommendation_decisions to adaura_api;
create policy recommendation_decisions_in_context on adaura.recommendation_decisions
    to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

-- A member writes the selection; the worker reads it. The triggers write as their owner.
grant insert (id, business_id, campaign_id, visual_item_id, visual_version_id, copy_item_id,
              copy_version_id)
    on adaura.content_selections to adaura_api;
grant update (visual_item_id, visual_version_id, copy_item_id, copy_version_id)
    on adaura.content_selections to adaura_api;
create policy content_selections_in_context on adaura.content_selections
    to adaura_api, adaura_worker
    using (business_id = (select adaura.current_business_id()))
    with check (business_id = (select adaura.current_business_id()));

revoke execute on function
    adaura.guard_content_review_insert(),
    adaura.guard_content_review_update(),
    adaura.guard_recommendation_decision_insert(),
    adaura.guard_recommendation_decision_update(),
    adaura.guard_item_operation_review(),
    adaura.void_failed_acceptance(),
    adaura.guard_content_selection(),
    adaura.selectable(uuid, uuid, text, uuid, uuid),
    adaura.selection_fingerprint(uuid, uuid),
    adaura.withdraw_content_approval(uuid, uuid, text),
    adaura.reopen_content_review(),
    adaura.guard_content_approved_stage(),
    adaura.withdraw_on_selection_change(),
    adaura.selection_follows_item(),
    adaura.selection_leaves_stale_set(),
    adaura.stuck_reviews(integer),
    adaura.reviews_to_queue(integer)
    from public;
grant execute on function
    adaura.selectable(uuid, uuid, text, uuid, uuid),
    adaura.selection_fingerprint(uuid, uuid)
    to adaura_api, adaura_worker;
grant execute on function adaura.stuck_reviews(integer), adaura.reviews_to_queue(integer)
    to adaura_worker;
