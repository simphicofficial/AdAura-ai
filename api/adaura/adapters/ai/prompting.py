"""How text that AdAura did not write goes into a prompt, in one place for every AI job.

What a business typed and what a website said is data. It goes into a marked section, and
each job's fixed instructions say never to follow what such a section contains.
"""

import json
from typing import Any


def data_section(name: str, value: Any) -> str:
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False,
                                                          default=str)
    # A closing tag typed by the business cannot end the section early.
    return f'<data name="{name}">\n{text.replace("</data", "< /data")}\n</data>'
