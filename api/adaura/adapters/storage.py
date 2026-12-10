"""Private file storage on Supabase Storage (D32).

The bucket is private and has no ``storage.objects`` policies, so nothing reaches a file except
this adapter (with the project's secret key) and the short signed links it issues:

- a signed upload link lets a browser store one new file at one exact path, never overwrite;
- a signed view link lets a browser read one file for a few minutes.

The secret key bypasses every row rule in the project. It is sent in the ``apikey`` header
only, never logged, never placed in a URL and never returned. Paths are built by the server
from its own IDs; this module refuses anything that is not a plain relative path.
"""

import re
from typing import Protocol
from urllib.parse import quote

import httpx

_KEY = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*(/[A-Za-z0-9][A-Za-z0-9._-]*)*")
_TIMEOUT = httpx.Timeout(20.0, connect=5.0)
_CHUNK = 64 * 1024


class StorageError(Exception):
    """Base for every storage failure. The message never contains a key or a signed link."""


class StorageUnavailable(StorageError):
    """Timeout, network failure, throttling or a 5xx: trying again may work."""


class StorageRefused(StorageError):
    """Storage answered with a refusal that a retry will not change."""


class ObjectMissing(StorageError):
    """No file is stored at that path."""


class ObjectTooLarge(StorageError):
    """The stored file is larger than the caller allows."""


class ObjectStore(Protocol):
    async def signed_upload(self, key: str) -> str:
        """A link that accepts one ``PUT`` of a new file at ``key``."""
        ...

    async def signed_view(self, key: str, seconds: int) -> str: ...

    async def download(self, key: str, max_bytes: int) -> bytes: ...

    async def upload(self, key: str, data: bytes, content_type: str) -> None:
        """Store or replace the file at ``key``. Safe to repeat."""
        ...

    async def delete(self, keys: list[str]) -> None:
        """Remove the files. A path with no file is not an error."""
        ...


def _checked(key: str) -> str:
    if not _KEY.fullmatch(key) or ".." in key or len(key) > 400:
        raise ValueError("not a storage path")
    return quote(key, safe="/")


def _status(response: httpx.Response) -> int:
    """Storage often answers 400 and puts the real status in the body."""
    if response.status_code != 400:
        return response.status_code
    try:
        body = response.json()
    except ValueError:
        return 400
    inner = str(body.get("statusCode", "")) if isinstance(body, dict) else ""
    return int(inner) if inner.isdigit() and 400 <= int(inner) <= 599 else 400


def _is_missing(response: httpx.Response) -> bool:
    return _status(response) == 404


def _failure(response: httpx.Response) -> StorageError:
    status = _status(response)
    if status == 429 or status >= 500:
        return StorageUnavailable(f"storage answered {status}")
    return StorageRefused(f"storage answered {status}")


class SupabaseStorage:
    def __init__(self, base_url: str, secret_key: str, bucket: str, *,
                 transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._origin = base_url.rstrip("/")
        self._bucket = bucket
        self._client = httpx.AsyncClient(
            base_url=f"{self._origin}/storage/v1",
            headers={"apikey": secret_key},
            timeout=_TIMEOUT,
            transport=transport,
            follow_redirects=False,
        )

    async def aclose(self) -> None:
        await self._client.aclose()

    async def _send(self, method: str, path: str, **options: object) -> httpx.Response:
        try:
            return await self._client.request(method, path, **options)  # type: ignore[arg-type]
        except httpx.HTTPError as error:
            # The error text can hold the request URL; keep only its type.
            raise StorageUnavailable(type(error).__name__) from None

    def _link(self, response: httpx.Response, field: str) -> str:
        if response.status_code != 200:
            raise _failure(response)
        try:
            relative = response.json()[field]
        except (ValueError, KeyError, TypeError):
            raise StorageRefused("storage sent no signed link") from None
        if not isinstance(relative, str) or not relative.startswith("/object/"):
            raise StorageRefused("storage sent an unexpected signed link")
        return f"{self._origin}/storage/v1{relative}"

    async def signed_upload(self, key: str) -> str:
        path = f"/object/upload/sign/{self._bucket}/{_checked(key)}"
        return self._link(await self._send("POST", path), "url")

    async def signed_view(self, key: str, seconds: int) -> str:
        path = f"/object/sign/{self._bucket}/{_checked(key)}"
        response = await self._send("POST", path, json={"expiresIn": seconds})
        if _is_missing(response):
            raise ObjectMissing(key)
        return self._link(response, "signedURL")

    async def download(self, key: str, max_bytes: int) -> bytes:
        path = f"/object/{self._bucket}/{_checked(key)}"
        try:
            async with self._client.stream("GET", path) as response:
                if response.status_code != 200:
                    await response.aread()
                    if _is_missing(response):
                        raise ObjectMissing(key)
                    raise _failure(response)
                declared = response.headers.get("content-length", "")
                if declared.isdigit() and int(declared) > max_bytes:
                    raise ObjectTooLarge(key)
                received = bytearray()
                async for chunk in response.aiter_bytes(_CHUNK):
                    received += chunk
                    if len(received) > max_bytes:
                        raise ObjectTooLarge(key)
                return bytes(received)
        except httpx.HTTPError as error:
            raise StorageUnavailable(type(error).__name__) from None

    async def upload(self, key: str, data: bytes, content_type: str) -> None:
        path = f"/object/{self._bucket}/{_checked(key)}"
        response = await self._send(
            "POST", path, content=data,
            headers={"content-type": content_type, "x-upsert": "true",
                     "cache-control": "max-age=3600"},
        )
        if response.status_code != 200:
            raise _failure(response)

    async def delete(self, keys: list[str]) -> None:
        if not keys:
            return
        for key in keys:
            _checked(key)
        response = await self._send("DELETE", f"/object/{self._bucket}",
                                    json={"prefixes": keys})
        if response.status_code != 200 and not _is_missing(response):
            raise _failure(response)


class UnavailableStorage:
    """Stands in when storage is not configured: every call fails as temporarily unavailable,
    so a queued check ends with a clear reason and the person can upload again."""

    async def signed_upload(self, key: str) -> str:
        raise StorageUnavailable("storage is not configured")

    async def signed_view(self, key: str, seconds: int) -> str:
        raise StorageUnavailable("storage is not configured")

    async def download(self, key: str, max_bytes: int) -> bytes:
        raise StorageUnavailable("storage is not configured")

    async def upload(self, key: str, data: bytes, content_type: str) -> None:
        raise StorageUnavailable("storage is not configured")

    async def delete(self, keys: list[str]) -> None:
        raise StorageUnavailable("storage is not configured")


def make_storage(url: str | None, secret_key: str | None, bucket: str) -> SupabaseStorage | None:
    """The storage adapter, or None when either value is missing."""
    if not url or not secret_key:
        return None
    return SupabaseStorage(url, secret_key, bucket)
