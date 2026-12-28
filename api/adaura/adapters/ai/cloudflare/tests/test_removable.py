"""This folder can be deleted without touching a feature (D58, the owner's rule)."""

import os
import subprocess
import sys
from pathlib import Path

import adaura
from adaura.adapters.ai import cloudflare

ROOT = Path(adaura.__file__).parent
FOLDER = Path(cloudflare.__file__).parent


def _naming_it(folder: Path) -> set[str]:
    return {path.relative_to(ROOT.parent).as_posix() for path in folder.rglob("*.py")
            if FOLDER not in path.parents
            and "cloudflare" in path.read_text(encoding="utf-8").casefold()}


def test_only_the_model_list_and_the_connection_point_know_it() -> None:
    assert _naming_it(ROOT) == {"adaura/domain/ai_models.py", "adaura/adapters/ai/image.py"}


def test_no_other_test_needs_it() -> None:
    assert _naming_it(ROOT.parent / "tests") == set()


def test_no_migration_knows_it() -> None:
    migrations = list((ROOT.parent / "supabase" / "migrations").glob("*.sql"))
    assert migrations
    assert not [m.name for m in migrations if "cloudflare" in m.read_text("utf-8").casefold()]


def test_both_apps_load_without_the_folder() -> None:
    """In a fresh process where importing it fails, as if it had been deleted."""
    code = ("import sys; sys.modules['adaura.adapters.ai.cloudflare'] = None\n"
            "import adaura.api.main, adaura.workers.resources as r\n"
            "assert {m.first.provider for m in r.image_models.values()} == {'fixture'}")
    jobs = ("PLAN", "COPY", "REVIEW", "FASHION_MODEL", "FITTING", "VISUAL", "EDIT")
    env = {**os.environ, "ADAURA_AI_PROVIDER": "fixture",
           **{f"ADAURA_AI_{job}": "fixture" for job in jobs}}
    done = subprocess.run([sys.executable, "-c", code], cwd=ROOT.parent, env=env,
                          capture_output=True, text=True, timeout=60)
    assert done.returncode == 0, done.stderr
