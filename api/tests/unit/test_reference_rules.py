from uuid import uuid4

import pytest

from adaura.domain.brand.references import (
    InvalidReferenceUrl,
    ReferenceRefused,
    ReferenceSite,
    ReferenceStatus,
    check_retry,
    normalize_reference_url,
    plan_reference_set,
)
from adaura.domain.identity.roles import MemberRole


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("example.com", "https://example.com/"),
        ("HTTPS://Example.COM/Shop?x=1#top", "https://example.com/Shop?x=1"),
        ("http://example.com:80/a", "http://example.com/a"),
        ("https://example.com:443", "https://example.com/"),
        ("  https://shop.example.pk/eid  ", "https://shop.example.pk/eid"),
        ("https://93.184.215.14/", "https://93.184.215.14/"),
    ],
)
def test_public_addresses_are_normalized(raw: str, expected: str) -> None:
    assert normalize_reference_url(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "ftp://example.com/",
        "javascript:alert(1)",
        "https://user:pass@example.com/",
        "https://example.com:8080/",
        "http://localhost/",
        "http://printer.local/",
        "http://intranet/",
        "http://127.0.0.1/",
        "http://10.0.0.5/",
        "http://192.168.1.1/",
        "http://169.254.169.254/latest/meta-data",
        "http://0.0.0.0/",
        "http://[::1]/",
        "http://[fd00::1]/",
        "http://[::ffff:127.0.0.1]/",
        "http://224.0.0.1/",
        "https://example.com/" + "a" * 2100,
    ],
)
def test_non_public_or_malformed_addresses_are_refused(raw: str) -> None:
    with pytest.raises(InvalidReferenceUrl):
        normalize_reference_url(raw)


def site(url: str, position: int, status: ReferenceStatus = ReferenceStatus.READY) -> ReferenceSite:
    return ReferenceSite(uuid4(), url, position, status, None, None, None)


def test_zero_references_is_a_valid_set() -> None:
    plan = plan_reference_set([], [], MemberRole.EDITOR)
    assert (plan.keep, plan.remove, plan.add) == ([], [], [])


def test_three_new_references_take_positions_one_to_three() -> None:
    plan = plan_reference_set(
        [], ["a.example.com", "b.example.com", "c.example.com"], MemberRole.OWNER
    )
    assert [position for position, _ in plan.add] == [1, 2, 3]


def test_a_fourth_reference_is_refused() -> None:
    urls = ["a.example.com", "b.example.com", "c.example.com", "d.example.com"]
    with pytest.raises(ReferenceRefused) as refused:
        plan_reference_set([], urls, MemberRole.OWNER)
    assert refused.value.code == "too_many"


def test_duplicates_collapse_before_the_limit_is_checked() -> None:
    urls = ["a.example.com", "https://A.example.com/", "b.example.com", "c.example.com"]
    plan = plan_reference_set([], urls, MemberRole.OWNER)
    assert [url for _, url in plan.add] == [
        "https://a.example.com/",
        "https://b.example.com/",
        "https://c.example.com/",
    ]


def test_unchanged_urls_are_kept_and_others_replaced_into_free_positions() -> None:
    kept = site("https://a.example.com/", 2)
    dropped = site("https://b.example.com/", 1)
    requested = ["a.example.com", "c.example.com"]
    plan = plan_reference_set([dropped, kept], requested, MemberRole.EDITOR)
    assert plan.keep == [kept]
    assert plan.remove == [dropped]
    assert plan.add == [(1, "https://c.example.com/")]


def test_a_bad_url_reports_its_index() -> None:
    with pytest.raises(ReferenceRefused) as refused:
        plan_reference_set([], ["a.example.com", "http://10.0.0.1/"], MemberRole.EDITOR)
    assert (refused.value.code, refused.value.index) == ("invalid_url", 1)


def test_a_viewer_cannot_change_references() -> None:
    with pytest.raises(ReferenceRefused) as refused:
        plan_reference_set([], ["a.example.com"], MemberRole.VIEWER)
    assert refused.value.code == "forbidden"


def test_only_a_failed_reference_can_be_retried() -> None:
    failed = site("https://a.example.com/", 1, ReferenceStatus.FAILED)
    assert check_retry(failed, MemberRole.EDITOR) is failed
    with pytest.raises(ReferenceRefused) as refused:
        check_retry(site("https://b.example.com/", 2), MemberRole.EDITOR)
    assert refused.value.code == "not_retryable"
    with pytest.raises(ReferenceRefused) as missing:
        check_retry(None, MemberRole.EDITOR)
    assert missing.value.code == "not_found"
