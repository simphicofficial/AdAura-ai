"""Readable text from a public web page, using only the standard library parser.

The output is plain text for planning context. Markup, scripts and form controls are dropped,
so nothing in the page can execute or be mistaken for structure.

Menus, headers, footers and dialogs are dropped too, because a prompt sees only the start of
the text and a shop's menu can fill it (D57). A page with almost nothing outside them keeps
everything, which also covers a menu whose closing tag is missing."""

import re
from dataclasses import dataclass
from html.parser import HTMLParser

from adaura.domain.brand.references import MIN_TEXT

MAX_TEXT = 20_000
MAX_TITLE = 300

_SKIP = {"script", "style", "noscript", "svg", "template", "iframe", "object", "canvas",
         "select", "option", "textarea", "button"}
_FURNITURE = {"nav", "header", "footer", "dialog"}
_BLOCK = {"p", "div", "section", "article", "header", "footer", "main", "aside", "li", "ul",
          "ol", "h1", "h2", "h3", "h4", "h5", "h6", "br", "tr", "table", "nav", "blockquote",
          "dialog"}
_VOID = {"br", "img", "hr", "meta", "link", "input", "source", "wbr", "area", "base", "col",
         "embed", "param", "track"}


@dataclass(frozen=True)
class PageText:
    title: str | None
    description: str | None
    text: str


class _Extractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.skip_depth = 0
        self.furniture_depth = 0
        self.in_title = False
        self.title: list[str] = []
        self.description: str | None = None
        self.parts: list[str] = []
        # The parts outside menus, headers, footers and dialogs.
        self.main: list[str] = []

    def _add(self, text: str) -> None:
        self.parts.append(text)
        if not self.furniture_depth:
            self.main.append(text)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "title":
            self.in_title = True
        elif tag == "meta":
            found = dict(attrs)
            name = (found.get("name") or found.get("property") or "").lower()
            if name in ("description", "og:description") and not self.description:
                self.description = (found.get("content") or "").strip() or None
        if tag in _SKIP and tag not in _VOID:
            self.skip_depth += 1
        if tag in _FURNITURE:
            self.furniture_depth += 1
        if tag in _BLOCK:
            self._add("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag == "title":
            self.in_title = False
        if tag in _SKIP and tag not in _VOID and self.skip_depth:
            self.skip_depth -= 1
        if tag in _FURNITURE and self.furniture_depth:
            self.furniture_depth -= 1
        if tag in _BLOCK:
            self._add("\n")

    def handle_data(self, data: str) -> None:
        if self.in_title:
            self.title.append(data)
        elif not self.skip_depth:
            self._add(data)


def _squash(text: str) -> str:
    lines = (re.sub(r"[ \t\r\f\v ]+", " ", line).strip() for line in text.split("\n"))
    return "\n".join(line for line in lines if line)


def extract_text(html: str) -> PageText:
    parser = _Extractor()
    parser.feed(html)
    parser.close()
    title = _squash(" ".join(parser.title))[:MAX_TITLE] or None
    body = _squash("".join(parser.main))
    if len(body) < MIN_TEXT:
        body = _squash("".join(parser.parts))
    description = parser.description
    if description:
        body = f"{_squash(description)}\n{body}" if body else _squash(description)
    return PageText(title=title, description=description, text=body[:MAX_TEXT])
