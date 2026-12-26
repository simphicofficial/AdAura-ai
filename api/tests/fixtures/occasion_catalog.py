"""The real occasion catalog, read from its migration, for tests that run the whole calendar."""

import json
import re
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

from adaura.domain.planning.occasions import CatalogOccasion, Kind, Region, parse_rule

MIGRATION = (Path(__file__).resolve().parents[2]
             / "supabase/migrations/20261205154923_occasions.sql")
_ROW = re.compile(
    r"\('(\w+)', '((?:[^']|'')*)', '(\w+)', '\{([^}]*)\}',\s*'(\{.*?\})',"
    r"\s*'\{([^}]*)\}', (\d+),\s*'((?:[^']|'')*)'\)", re.S)


def real_catalog() -> list[CatalogOccasion]:
    seed = MIGRATION.read_text(encoding="utf-8").split("insert into adaura.occasions (key", 1)[1]
    return [
        CatalogOccasion(uuid5(NAMESPACE_URL, key), key, name.replace("''", "'"), Kind(kind),
                        frozenset(Region(code) for code in regions.split(",")),
                        parse_rule(Kind(kind), json.loads(rule)), tuple(tags.split(",")),
                        int(lead), tone)
        for key, name, kind, regions, rule, tags, lead, tone in _ROW.findall(seed)
    ]
