"""What a campaign's generated content is made from, and what happens to that content when its
inputs change (FR-041, D34).

A generation set names its inputs with a fingerprint. Two rules follow, and every writer of
those inputs applies them through this module:

- **The lock.** While a set is being generated (campaign stage ``generating``) the inputs
  cannot change, so a member never pays for pictures they can no longer use.
- **Staleness.** After a change, every delivered set whose fingerprint no longer matches is
  marked ``stale``, and a campaign that was waiting for content review goes back to
  ``creative_input``.
- **Nothing selected or approved outlives its inputs** (D42). The database clears a selection
  side when its set becomes stale and withdraws the G2 approval over it. A side in a set that
  is running again ("retry missing") is not reached by that trigger, so ``invalidate_content``
  clears it here, in the same transaction as the change.

This module reads fittings and creative inputs with its own queries, so the stores that write
them can import it without a cycle. Callers have already superseded fittings that no longer
match (``supersede_stale``), which makes the accepted fitting the current one.
"""

from dataclasses import dataclass
from uuid import UUID

from psycopg import AsyncConnection

from adaura.domain.creative.generation import (
    STAGE_APPROVED,
    STAGE_GENERATING,
    STAGE_INPUT,
    STAGE_REVIEW,
    CampaignState,
)

EDITABLE_STATUSES = ("draft", "review")
_CAMPAIGN = ("select c.status::text, c.stage, c.presentation_mode::text, c.revision,"
             " c.objective::text, v.version from adaura.campaigns c"
             " join adaura.brand_versions v"
             "   on v.business_id = c.business_id and v.id = c.brand_version_id"
             " where c.business_id = %s and c.id = %s")
_CAMPAIGN_LOCKED = _CAMPAIGN + " for update of c"


@dataclass(frozen=True)
class Snapshot:
    state: CampaignState
    revision: int
    objective: str


async def _approved_plan(conn: AsyncConnection, business_id: UUID,
                         campaign_id: UUID) -> UUID | None:
    """The latest plan version, when its G1 approval stands."""
    cursor = await conn.execute(
        "select p.id from adaura.plan_versions p"
        " where p.business_id = %s and p.campaign_id = %s"
        " order by p.version desc limit 1",
        (business_id, campaign_id),
    )
    latest = await cursor.fetchone()
    if latest is None:
        return None
    cursor = await conn.execute(
        "select 1 from adaura.approvals a"
        " where a.business_id = %s and a.campaign_id = %s and a.gate = 'g1'"
        " and a.target_id = %s and a.decision = 'approved' and a.superseded_at is null",
        (business_id, campaign_id, latest[0]),
    )
    return latest[0] if await cursor.fetchone() is not None else None


async def load_snapshot(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                        lock: bool = False) -> Snapshot | None:
    cursor = await conn.execute(_CAMPAIGN_LOCKED if lock else _CAMPAIGN,
                                (business_id, campaign_id))
    row = await cursor.fetchone()
    if row is None:
        return None
    mode = str(row[2])
    cursor = await conn.execute(
        "select asset_id, is_primary from adaura.campaign_creative_input_images"
        " where business_id = %s and campaign_id = %s order by position",
        (business_id, campaign_id),
    )
    images = await cursor.fetchall()
    fitting_id: UUID | None = None
    if mode == "on_model":
        cursor = await conn.execute(
            "select id from adaura.campaign_fittings"
            " where business_id = %s and campaign_id = %s and status = 'accepted'",
            (business_id, campaign_id),
        )
        fitting = await cursor.fetchone()
        fitting_id = fitting[0] if fitting else None
    state = CampaignState(
        editable=row[0] in EDITABLE_STATUSES,
        stage=str(row[1]),
        mode=mode,
        plan_version_id=await _approved_plan(conn, business_id, campaign_id),
        images=tuple(image[0] for image in images),
        primary_image=next((image[0] for image in images if image[1]), None),
        fitting_id=fitting_id,
        brand_version=int(row[5]),
    )
    return Snapshot(state, int(row[3]), str(row[4]))


async def is_generating(conn: AsyncConnection, business_id: UUID, campaign_id: UUID) -> bool:
    """Whether a set is being generated for the campaign. Call it with the campaign row
    locked: the request for a set takes the same lock before it moves the stage."""
    cursor = await conn.execute(
        "select stage = %s from adaura.campaigns where business_id = %s and id = %s",
        (STAGE_GENERATING, business_id, campaign_id),
    )
    row = await cursor.fetchone()
    return bool(row and row[0])


async def reviewable_exists(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                            fingerprint: str | None) -> bool:
    """Whether a delivered set made from the campaign as it stands has at least one visual and
    one text: that is what content review needs."""
    cursor = await conn.execute(
        "select 1 from adaura.generation_sets s"
        " where s.business_id = %s and s.campaign_id = %s"
        " and s.status in ('complete', 'partial') and s.input_fingerprint = %s"
        " and exists (select 1 from adaura.creative_items i"
        "   where i.business_id = s.business_id and i.set_id = s.id"
        "   and i.kind = 'visual' and i.status = 'ready')"
        " and exists (select 1 from adaura.creative_items i"
        "   where i.business_id = s.business_id and i.set_id = s.id"
        "   and i.kind = 'copy' and i.status = 'ready') limit 1",
        (business_id, campaign_id, fingerprint),
    )
    return await cursor.fetchone() is not None


async def content_approved(conn: AsyncConnection, business_id: UUID,
                           campaign_id: UUID) -> bool:
    """Whether a G2 approval stands over the campaign's selection."""
    cursor = await conn.execute(
        "select 1 from adaura.approvals where business_id = %s and campaign_id = %s"
        " and gate = 'g2' and decision = 'approved' and superseded_at is null",
        (business_id, campaign_id),
    )
    return await cursor.fetchone() is not None


@dataclass(frozen=True)
class Mark:
    """Where one item stands on the way to G2: the latest review of the version it shows, and
    whether the campaign's selection names it. The full review is read from the review list."""

    review_id: UUID | None = None
    review_status: str | None = None
    score: int | None = None
    selected: bool = False


async def item_marks(conn: AsyncConnection, business_id: UUID, campaign_id: UUID,
                     set_id: UUID) -> dict[UUID, Mark]:
    """The mark of every item of a set that has one, in one query."""
    cursor = await conn.execute(
        "select i.id, r.id, r.status, r.score,"
        " coalesce(i.id in (s.visual_item_id, s.copy_item_id), false)"
        " from adaura.creative_items i"
        " left join lateral (select r.id, r.status, r.score from adaura.content_reviews r"
        "   where r.business_id = i.business_id and r.version_id = i.current_version_id"
        "   order by r.number desc limit 1) r on true"
        " left join adaura.content_selections s"
        "   on s.business_id = i.business_id and s.campaign_id = %s"
        " where i.business_id = %s and i.set_id = %s",
        (campaign_id, business_id, set_id),
    )
    return {row[0]: Mark(row[1], row[2], row[3], bool(row[4]))
            for row in await cursor.fetchall() if row[1] is not None or row[4]}


# Clears each side of the selection whose item is not in a set made from the campaign as it
# stands (``current``). The database's own trigger does this for a set that becomes stale;
# this also reaches a set that is running again. A cleared side withdraws G2 by trigger.
_CURRENT_ITEMS = ("select i.id from adaura.creative_items i join adaura.generation_sets s"
                  " on s.business_id = i.business_id and s.id = i.set_id"
                  " where i.business_id = %(business)s and s.campaign_id = %(campaign)s"
                  " and s.status <> 'stale' and s.input_fingerprint = %(fingerprint)s")
_CLEAR_UNMATCHED = (
    f"with current as ({_CURRENT_ITEMS})"  # noqa: S608 -- constants only, values bound
    " update adaura.content_selections c set"
    " visual_item_id = case when v.id is not null then c.visual_item_id end,"
    " visual_version_id = case when v.id is not null then c.visual_version_id end,"
    " copy_item_id = case when t.id is not null then c.copy_item_id end,"
    " copy_version_id = case when t.id is not null then c.copy_version_id end"
    " from adaura.content_selections s"
    " left join current v on v.id = s.visual_item_id"
    " left join current t on t.id = s.copy_item_id"
    " where c.id = s.id and s.business_id = %(business)s and s.campaign_id = %(campaign)s"
    " and ((s.visual_item_id is not null and v.id is null)"
    "   or (s.copy_item_id is not null and t.id is null))")


async def invalidate_content(conn: AsyncConnection, business_id: UUID,
                             campaign_id: UUID) -> tuple[UUID, ...]:
    """Mark the delivered sets that no longer match the campaign as stale, clear what was
    selected from content that no longer matches, and send a campaign that has nothing left
    to review back to its inputs. Call it in the transaction that changed an input, as the
    acting member. A running set is left to its worker, which rechecks the inputs before it
    closes the set. Returns the sets marked.

    The stage is read again after the writes: marking a set stale or clearing a side makes
    the database withdraw a standing G2, which moves ``content_approved`` to
    ``content_review`` before this decides whether anything is left to review."""
    snapshot = await load_snapshot(conn, business_id, campaign_id, lock=True)
    if snapshot is None:
        return ()
    fingerprint = snapshot.state.fingerprint
    cursor = await conn.execute(
        "update adaura.generation_sets set status = 'stale'"
        " where business_id = %s and campaign_id = %s"
        " and status in ('complete', 'partial', 'failed')"
        " and input_fingerprint is distinct from %s returning id",
        (business_id, campaign_id, fingerprint),
    )
    stale = tuple(row[0] for row in await cursor.fetchall())
    if snapshot.state.editable:
        # The audit row of a withdrawal names its cause; the default is "selection_changed".
        await conn.execute("select set_config('adaura.withdraw_reason', 'set_stale', true)")
        await conn.execute(_CLEAR_UNMATCHED, {"business": business_id, "campaign": campaign_id,
                                              "fingerprint": fingerprint})
        await conn.execute("select set_config('adaura.withdraw_reason', '', true)")
    if (snapshot.state.stage in (STAGE_REVIEW, STAGE_APPROVED)
            and not await reviewable_exists(conn, business_id, campaign_id, fingerprint)):
        await conn.execute(
            "update adaura.campaigns set stage = %s"
            " where business_id = %s and id = %s and stage = %s",
            (STAGE_INPUT, business_id, campaign_id, STAGE_REVIEW),
        )
    return stale
