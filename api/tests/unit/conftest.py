"""Fixtures that more than one unit test file uses.

``desk``, ``reviewed`` and ``approved`` are the three states the review route tests
(``test_review_routes.py``) and the selection and G2 route tests
(``test_selection_routes.py``) start from. A test file that defines a fixture of the same
name keeps its own."""

from datetime import UTC, time

import pytest

from adaura.domain import ai_models
from tests.unit.review_route_desk import Desk


@pytest.fixture
def trial(monkeypatch: pytest.MonkeyPatch) -> None:
    """A made-up provider for development only, with one daily amount for all its models. Tests
    use it and never a real one, because a real one may be removed (D58)."""
    provider = ai_models.Provider(development_only=True, daily_reset=time(0, 5, tzinfo=UTC),
                                  shared_daily_amount=True)
    price = ai_models.ModelPrice(0, 0, 2_000)
    monkeypatch.setitem(ai_models.PROVIDERS, "trial", provider)  # type: ignore[arg-type]
    for model in (ai_models.Model("trial", "painter", "picture", 4, price),
                  ai_models.Model("trial", "words-only", "picture", 0, price)):
        monkeypatch.setitem(ai_models._BY_KEY, model.key, model)


@pytest.fixture
def desk() -> Desk:
    return Desk()


@pytest.fixture
def reviewed(desk: Desk) -> Desk:
    desk.reviews.review_shown()
    return desk


@pytest.fixture
def approved(reviewed: Desk) -> Desk:
    assert reviewed.select().status_code == 200
    answer = reviewed.decide()
    assert answer.status_code == 202, answer.json()
    return reviewed
