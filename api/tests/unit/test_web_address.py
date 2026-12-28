"""The one check every web address a member types goes through."""

import pytest

from adaura.domain.web_address import MAX_URL_LENGTH, InvalidWebAddress, public_web_address


@pytest.mark.parametrize(("typed", "stored"), [
    ("https://shop.example.com/lawn?size=m#photos", "https://shop.example.com/lawn?size=m#photos"),
    ("  shop.example.com/lawn ", "https://shop.example.com/lawn"),
    ("HTTP://Shop.Example.com", "http://shop.example.com/"),
    ("https://shop.example.com:443/a", "https://shop.example.com/a"),
])
def test_an_address_is_stored_in_one_form(typed: str, stored: str) -> None:
    assert public_web_address(typed) == stored


@pytest.mark.parametrize("typed", [
    "", "   ", "shop", "javascript:alert(1)", "ftp://shop.example.com", "mailto:a@example.com",
    "https://user:secret@shop.example.com", "https://localhost/a", "https://127.0.0.1/a",
    "https://10.0.0.4/a", "https://shop.internal/a", "https://shop.example.com:8080/a",
    "https://shop.example.com/" + "a" * MAX_URL_LENGTH,
])
def test_anything_else_is_refused(typed: str) -> None:
    with pytest.raises(InvalidWebAddress):
        public_web_address(typed)
