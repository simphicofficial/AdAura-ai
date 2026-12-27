"""What the published API must not tell customers: which AI model or provider did the work (D59).
The database keeps both for our own records."""

import json
from typing import Any

from adaura.adapters.generations import Version
from adaura.api.content import VersionOut
from adaura.api.main import app
from adaura.api.routes.planning import PlanOut
from adaura.domain.ai_models import MODELS, PROVIDERS


def test_no_field_names_the_ai_that_made_something() -> None:
    schemas: dict[str, Any] = app.openapi()["components"]["schemas"]
    found = {f"{name}.{field}" for name, schema in schemas.items()
             for field, kind in schema.get("properties", {}).items()
             if field in {"prompt_version", "ai_model", "ai_provider"}
             # ``model`` may be a fashion model, which is an object, but never a text.
             or (field == "model" and "string" in json.dumps(kind))}
    assert found == set()


def test_the_contract_mentions_no_model_or_provider() -> None:
    contract = json.dumps(app.openapi()).lower()
    names = {model.name for model in MODELS} | PROVIDERS.keys()
    assert {name for name in names if name in contract} == set()


def test_we_still_keep_the_model_for_our_own_records() -> None:
    kept = {"model", "prompt_version"}
    assert kept <= set(Version.__dataclass_fields__)
    assert not kept & (VersionOut.model_fields.keys() | PlanOut.model_fields.keys())
