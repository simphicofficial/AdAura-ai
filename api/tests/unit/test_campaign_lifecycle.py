import re
from pathlib import Path

import pytest
from hypothesis import given
from hypothesis import strategies as st

from adaura.domain.campaigns.lifecycle import (
    TERMINAL,
    TRANSITIONS,
    CampaignStatus,
    TransitionRefused,
    can_transition,
    transition,
)

MIGRATION = next(
    (Path(__file__).resolve().parents[2] / "supabase" / "migrations").glob("*_campaigns_core.sql")
)


def sql_transitions() -> set[tuple[str, str]]:
    body = MIGRATION.read_text(encoding="utf-8")
    function = body[body.index("function adaura.campaign_transition_allowed"):]
    function = function[: function.index("$$;")]
    return set(re.findall(r"\('([a-z_]+)', '([a-z_]+)'\)", function))


def test_the_database_guard_and_the_domain_allow_the_same_moves() -> None:
    assert sql_transitions() == {(a.value, b.value) for a, b in TRANSITIONS}


def test_the_migration_enum_lists_every_status() -> None:
    body = MIGRATION.read_text(encoding="utf-8")
    enum = body[body.index("create type adaura.campaign_status"):]
    enum = enum[: enum.index(");")]
    assert re.findall(r"'([a-z_]+)'", enum) == [s.value for s in CampaignStatus]


def test_every_status_is_reachable_from_draft() -> None:
    seen, frontier = {CampaignStatus.DRAFT}, [CampaignStatus.DRAFT]
    while frontier:
        current = frontier.pop()
        for a, b in TRANSITIONS:
            if a is current and b not in seen:
                seen.add(b)
                frontier.append(b)
    assert seen == set(CampaignStatus)


def test_completed_is_terminal_and_nothing_returns_to_draft_after_publishing() -> None:
    assert all(a not in TERMINAL for a, _ in TRANSITIONS)
    publishing = {CampaignStatus.SUBMITTING, CampaignStatus.SUBMITTED, CampaignStatus.ACTIVE}
    assert not any(a in publishing and b is CampaignStatus.DRAFT for a, b in TRANSITIONS)


def test_a_refused_move_names_both_states() -> None:
    with pytest.raises(TransitionRefused) as refused:
        transition(CampaignStatus.DRAFT, CampaignStatus.ACTIVE)
    assert refused.value.current is CampaignStatus.DRAFT
    assert refused.value.target is CampaignStatus.ACTIVE


@given(st.lists(st.sampled_from(list(CampaignStatus)), max_size=40))
def test_any_sequence_of_requests_only_follows_listed_moves(requests: list[CampaignStatus]) -> None:
    state = CampaignStatus.DRAFT
    for target in requests:
        before = state
        try:
            state = transition(state, target)
        except TransitionRefused:
            assert not can_transition(before, target)
            assert state is before
        else:
            assert (before, target) in TRANSITIONS
