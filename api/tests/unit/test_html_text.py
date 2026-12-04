from adaura.adapters.html_text import MAX_TEXT, extract_text


def test_title_description_and_visible_text_are_kept() -> None:
    page = extract_text(
        "<html><head><title> Noor  Threads </title>"
        '<meta name="description" content="Lawn suits for Eid">'
        "<style>body{color:red}</style><script>alert('x')</script></head>"
        "<body><h1>New in</h1><p>Embroidered&nbsp;lawn &amp; chiffon.</p>"
        "<noscript>enable js</noscript><button>Buy</button></body></html>"
    )
    assert page.title == "Noor Threads"
    assert page.description == "Lawn suits for Eid"
    assert page.text.splitlines() == ["Lawn suits for Eid", "New in", "Embroidered lawn & chiffon."]


def test_unclosed_head_and_form_wrappers_keep_the_body_text() -> None:
    page = extract_text("<html><head><title>T</title><body><form><p>Inside form</p></form>")
    assert "Inside form" in page.text


def test_text_is_truncated() -> None:
    page = extract_text("<p>" + "word " * 10_000 + "</p>")
    assert len(page.text) == MAX_TEXT
