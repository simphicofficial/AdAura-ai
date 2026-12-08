"""Fixtures that more than one unit test file uses.

``desk``, ``reviewed`` and ``approved`` are the three states the review route tests
(``test_review_routes.py``) and the selection and G2 route tests
(``test_selection_routes.py``) start from. A test file that defines a fixture of the same
name keeps its own."""

import pytest

from tests.unit.review_route_desk import Desk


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
