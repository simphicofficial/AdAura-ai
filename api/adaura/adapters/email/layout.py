"""The one design every AdAura email uses (D56), as HTML and as plain text.

Email programs are not browsers. What must stay true:

* Tables and inline styles only: Outlook and Gmail drop most other CSS. The ``<style>`` block
  may only improve small screens, never carry something the email needs.
* No pictures. Many programs hide them until the reader agrees, and one from our server would
  tell us who opened the email, which AdAura does not track (D53).
* Every value is escaped. A business writes its own name and its own occasions.
* The plain text says everything the HTML says, including every link.
* Colours are those of ``design.md``; an email cannot read the web app's CSS variables.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from html import escape

from adaura.domain.email_content import Action, DateItem, EmailContent

INK, SLATE, LINE = "#1B1830", "#5F5A75", "#E6E3F0"
PAGE, CARD, PANEL, PANEL_TEXT = "#F7F6FB", "#FFFFFF", "#1F1745", "#D9D3F2"
VIOLET, VIOLET_INK, SUN = "#6D4AFF", "#5A35F0", "#FFD76A"
FONT = "Manrope,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"


@dataclass(frozen=True)
class Footer:
    """The part of the footer that depends on the recipient or the installation. The postal
    address is required by law in several countries for emails that promote a product."""

    unsubscribe_url: str
    settings_url: str
    postal_address: str | None = None


def render_html(content: EmailContent, footer: Footer) -> str:
    items = "".join(_item(item, first=index == 0) for index, item in enumerate(content.items))
    more = (f'<tr><td class="pad" style="padding:4px 32px 32px;">{_link(content.more)}</td></tr>'
            if content.more else '<tr><td style="height:12px;line-height:12px;">&nbsp;</td></tr>')
    address = (f'<br><span style="color:{SLATE};">{escape(footer.postal_address)}</span>'
               if footer.postal_address else "")
    small = f"font-family:{FONT};font-size:13px;line-height:20px;color:{SLATE};"
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>{escape(content.subject)}</title>
<style>@media (max-width:480px){{.pad{{padding-left:20px!important;padding-right:20px!important}}\
.h1{{font-size:25px!important;line-height:31px!important}}}}</style>
</head>
<body style="margin:0;padding:0;background:{PAGE};">
<div style="display:none;max-height:0;overflow:hidden;">{escape(content.preview)}\
{"&#847;&zwnj;&nbsp;" * 40}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{PAGE}">
<tr><td align="center" style="padding:28px 12px 36px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;">
<tr><td class="pad" style="padding:0 32px 18px;">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td width="32" height="32" align="center" bgcolor="{VIOLET}" style="border-radius:10px;\
font-family:{FONT};font-size:17px;line-height:32px;font-weight:800;color:#FFFFFF;">A</td>
<td style="padding-left:10px;font-family:{FONT};font-size:18px;line-height:32px;\
font-weight:800;color:{INK};">AdAura</td>
</tr></table></td></tr>
<tr><td bgcolor="{CARD}" style="border:1px solid {LINE};border-radius:20px;overflow:hidden;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td class="pad" bgcolor="{PANEL}" style="padding:32px;border-radius:19px 19px 0 0;">
<p style="margin:0 0 8px;font-family:{FONT};font-size:14px;line-height:20px;\
font-weight:600;color:{SUN};">{escape(content.eyebrow)}</p>
<h1 class="h1" style="margin:0 0 10px;font-family:{FONT};font-size:29px;line-height:36px;\
font-weight:800;letter-spacing:-0.02em;color:#FFFFFF;">{escape(content.heading)}</h1>
<p style="margin:0;font-family:{FONT};font-size:16px;line-height:24px;color:{PANEL_TEXT};">\
{escape(content.intro)}</p>
</td></tr>
{items}{more}
</table></td></tr>
<tr><td class="pad" style="padding:22px 32px 0;">
<p style="margin:0 0 10px;{small}">{escape(content.reason)}</p>
<p style="margin:0;{small}"><a href="{escape(footer.unsubscribe_url)}" \
style="color:{VIOLET_INK};">Stop these emails</a> &nbsp;&middot;&nbsp; \
<a href="{escape(footer.settings_url)}" style="color:{VIOLET_INK};">Email settings</a>{address}</p>
</td></tr>
</table></td></tr></table>
</body>
</html>
"""


def _item(item: DateItem, *, first: bool) -> str:
    """The first entry gets the filled button; one filled button per email keeps it clear."""
    line = "" if first else f"border-top:1px solid {LINE};"
    details = "".join(
        f'<p style="margin:3px 0 0;font-family:{FONT};font-size:15px;line-height:22px;'
        f'color:{SLATE};">{escape(detail)}</p>' for detail in item.details)
    action = _button(item.action) if first else _link(item.action)
    return f"""<tr><td class="pad" style="padding:0 32px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="{line}"><tr>
<td width="60" valign="top" style="padding:26px 0;">
<table role="presentation" width="60" cellpadding="0" cellspacing="0" bgcolor="{SUN}" \
style="border-radius:14px;"><tr><td align="center" style="padding:9px 0 10px;font-family:{FONT};\
color:{INK};"><span style="display:block;font-size:12px;line-height:15px;font-weight:700;">\
{item.on:%b}</span><span style="display:block;font-size:24px;line-height:28px;font-weight:800;">\
{item.on.day}</span></td></tr></table></td>
<td valign="top" style="padding:26px 0 26px 18px;">
<h2 style="margin:0;font-family:{FONT};font-size:19px;line-height:26px;font-weight:800;\
color:{INK};">{escape(item.title)}</h2>
{details}
<div style="padding-top:16px;">{action}</div>
</td></tr></table></td></tr>
"""


def _button(action: Action) -> str:
    return (f'<table role="presentation" cellpadding="0" cellspacing="0"><tr>'
            f'<td bgcolor="{VIOLET}" style="border-radius:12px;">'
            f'<a href="{escape(action.url)}" style="display:inline-block;padding:12px 22px;'
            f'font-family:{FONT};font-size:15px;line-height:22px;font-weight:700;color:#FFFFFF;'
            f'text-decoration:none;">{escape(action.label)}</a></td></tr></table>')


def _link(action: Action) -> str:
    return (f'<a href="{escape(action.url)}" style="font-family:{FONT};font-size:15px;'
            f'line-height:22px;font-weight:700;color:{VIOLET_INK};">{escape(action.label)}</a>')


def render_text(content: EmailContent, footer: Footer) -> str:
    blocks: list[Sequence[str]] = [[content.heading], [content.intro]]
    blocks += [[item.title, *item.details, f"{item.action.label}: {item.action.url}"]
               for item in content.items]
    if content.more:
        blocks.append([f"{content.more.label}: {content.more.url}"])
    blocks.append([content.reason, f"Stop these emails: {footer.unsubscribe_url}",
                   f"Email settings: {footer.settings_url}",
                   *([footer.postal_address] if footer.postal_address else [])])
    return "\n\n".join("\n".join(block) for block in blocks) + "\n"
