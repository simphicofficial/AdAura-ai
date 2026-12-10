"""The Supabase Storage adapter against a scripted transport. The shapes here were checked
against the cloud test project on 2026-12-06 (errors arrive as 400 with the status in the body)."""

import json
from collections.abc import Callable

import httpx
import pytest

from adaura.adapters.storage import (
    ObjectMissing,
    ObjectTooLarge,
    StorageRefused,
    StorageUnavailable,
    SupabaseStorage,
    UnavailableStorage,
    make_storage,
)

pytestmark = pytest.mark.anyio
ORIGIN = "https://project.supabase.co"
SECRET = "sb_secret_unit_test_value"
KEY = "b/11111111-1111-1111-1111-111111111111/a/22222222-2222-2222-2222-222222222222/original.png"
BASE = f"/storage/v1/object/adaura-private/{KEY}"

Handler = Callable[[httpx.Request], httpx.Response]


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


def storage(handler: Handler) -> tuple[SupabaseStorage, list[httpx.Request]]:
    seen: list[httpx.Request] = []

    def record(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    return SupabaseStorage(ORIGIN, SECRET, "adaura-private",
                           transport=httpx.MockTransport(record)), seen


def inner(status: int, error: str = "x") -> httpx.Response:
    return httpx.Response(400, json={"statusCode": str(status), "error": error, "message": "m"})


async def test_a_signed_upload_link_is_absolute_and_the_key_stays_in_a_header() -> None:
    store, seen = storage(lambda r: httpx.Response(
        200, json={"url": f"/object/upload/sign/adaura-private/{KEY}?token=t0"}))
    link = await store.signed_upload(KEY)
    assert link == f"{ORIGIN}/storage/v1/object/upload/sign/adaura-private/{KEY}?token=t0"
    request = seen[0]
    assert request.method == "POST"
    assert request.url.path == f"/storage/v1/object/upload/sign/adaura-private/{KEY}"
    assert request.headers["apikey"] == SECRET
    assert "authorization" not in request.headers and SECRET not in str(request.url)
    assert "x-upsert" not in request.headers


async def test_a_view_link_carries_its_lifetime() -> None:
    store, seen = storage(lambda r: httpx.Response(
        200, json={"signedURL": f"/object/sign/adaura-private/{KEY}?token=t1"}))
    link = await store.signed_view(KEY, 300)
    assert link == f"{ORIGIN}/storage/v1/object/sign/adaura-private/{KEY}?token=t1"
    assert json.loads(seen[0].content) == {"expiresIn": 300}


async def test_a_missing_file_is_reported_as_missing() -> None:
    store, _ = storage(lambda r: inner(404, "not_found"))
    with pytest.raises(ObjectMissing):
        await store.download(KEY, 100)
    with pytest.raises(ObjectMissing):
        await store.signed_view(KEY, 300)
    plain, _ = storage(lambda r: httpx.Response(404))
    with pytest.raises(ObjectMissing):
        await plain.download(KEY, 100)


async def test_a_download_stops_at_the_callers_limit() -> None:
    store, seen = storage(lambda r: httpx.Response(200, content=b"x" * 500))
    assert await store.download(KEY, 500) == b"x" * 500
    assert seen[0].method == "GET" and seen[0].url.path == BASE
    with pytest.raises(ObjectTooLarge):
        await store.download(KEY, 499)

    def unsized(request: httpx.Request) -> httpx.Response:
        async def body():  # type: ignore[no-untyped-def]
            for _ in range(10):
                yield b"y" * 100
        return httpx.Response(200, content=body())

    streamed, _ = storage(unsized)
    with pytest.raises(ObjectTooLarge):
        await streamed.download(KEY, 250)


async def test_an_upload_replaces_and_names_its_type() -> None:
    store, seen = storage(lambda r: httpx.Response(200, json={"Key": "k"}))
    await store.upload(KEY, b"bytes", "image/png")
    request = seen[0]
    assert request.method == "POST" and request.url.path == BASE
    assert request.headers["content-type"] == "image/png"
    assert request.headers["x-upsert"] == "true" and request.content == b"bytes"


async def test_delete_sends_the_paths_and_ignores_missing_files() -> None:
    store, seen = storage(lambda r: httpx.Response(200, json=[]))
    await store.delete([KEY])
    assert seen[0].method == "DELETE"
    assert seen[0].url.path == "/storage/v1/object/adaura-private"
    assert json.loads(seen[0].content) == {"prefixes": [KEY]}
    await store.delete([])
    assert len(seen) == 1
    missing, _ = storage(lambda r: inner(404, "not_found"))
    await missing.delete([KEY])


@pytest.mark.parametrize("response", [
    httpx.Response(500), httpx.Response(503), httpx.Response(429), inner(500), inner(503),
    inner(429),
])
async def test_outages_and_throttling_can_be_retried(response: httpx.Response) -> None:
    store, _ = storage(lambda r: response)
    for call in (store.signed_upload(KEY), store.signed_view(KEY, 60), store.download(KEY, 10),
                 store.upload(KEY, b"x", "image/png"), store.delete([KEY])):
        with pytest.raises(StorageUnavailable):
            await call


@pytest.mark.parametrize("response", [
    httpx.Response(401), httpx.Response(403), inner(409, "Duplicate"), inner(415),
    httpx.Response(400, content=b"not json"), httpx.Response(400, json=["odd"]),
])
async def test_refusals_are_not_retried(response: httpx.Response) -> None:
    store, _ = storage(lambda r: response)
    for call in (store.signed_upload(KEY), store.signed_view(KEY, 60), store.download(KEY, 10),
                 store.upload(KEY, b"x", "image/png"), store.delete([KEY])):
        with pytest.raises(StorageRefused):
            await call


async def test_network_failures_hide_the_request_details() -> None:
    def broken(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout(f"timed out calling {request.url} with {SECRET}")

    store, _ = storage(broken)
    for call in (store.signed_upload(KEY), store.download(KEY, 10)):
        with pytest.raises(StorageUnavailable) as caught:
            await call
        assert SECRET not in str(caught.value) and "supabase" not in str(caught.value)
        assert caught.value.__cause__ is None


@pytest.mark.parametrize("body", [
    {"url": "https://evil.example/object/x"}, {"url": 7}, {"other": "x"}, ["x"],
])
async def test_an_unexpected_signed_link_is_refused(body: object) -> None:
    store, _ = storage(lambda r: httpx.Response(200, json=body))
    with pytest.raises(StorageRefused):
        await store.signed_upload(KEY)
    text, _ = storage(lambda r: httpx.Response(200, content=b"<html>"))
    with pytest.raises(StorageRefused):
        await text.signed_view(KEY, 60)


@pytest.mark.parametrize("key", [
    "", "/b/x", "b//x", "b/../x", "b/x/", "b/x?token=1", "b/x y", "b/x#y", "..", "b/%2e%2e/x",
    "http://evil.example/x", "b/" + "a" * 400,
])
async def test_anything_but_a_plain_relative_path_is_refused_without_a_request(key: str) -> None:
    store, seen = storage(lambda r: httpx.Response(200, json={}))
    for call in (lambda: store.signed_upload(key), lambda: store.signed_view(key, 60),
                 lambda: store.download(key, 10), lambda: store.upload(key, b"x", "image/png"),
                 lambda: store.delete([KEY, key])):
        with pytest.raises(ValueError, match="not a storage path"):
            await call()
    assert seen == []


async def test_storage_that_is_not_configured_fails_as_unavailable() -> None:
    assert make_storage(None, SECRET, "adaura-private") is None
    assert make_storage(ORIGIN, None, "adaura-private") is None
    made = make_storage(ORIGIN, SECRET, "adaura-private")
    assert isinstance(made, SupabaseStorage)
    await made.aclose()
    off = UnavailableStorage()
    for call in (off.signed_upload(KEY), off.signed_view(KEY, 60), off.download(KEY, 10),
                 off.upload(KEY, b"x", "image/png"), off.delete([KEY])):
        with pytest.raises(StorageUnavailable):
            await call
