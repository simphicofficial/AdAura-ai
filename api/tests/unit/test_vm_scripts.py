"""The VM scripts in ``infra/azure/vm`` must give Compose the deployed image.

The Compose files refuse to load without ``ADAURA_IMAGE``. ``ship-logs.sh`` once left it out, so
Compose listed no services, no worker line reached Log Analytics and the alerts that read those
lines could not work, while the script itself still ended successfully.
"""

import re
from pathlib import Path

import pytest

VM = Path(__file__).parents[3] / "infra" / "azure" / "vm"
SCRIPTS = sorted(path for path in VM.glob("*.sh") if "docker compose" in path.read_text("utf-8"))


def test_the_scripts_that_use_compose_are_found() -> None:
    assert {path.name for path in SCRIPTS} >= {"deploy.sh", "ship-logs.sh"}


@pytest.mark.parametrize("script", SCRIPTS, ids=lambda path: path.name)
def test_every_compose_command_reads_the_deployed_image(script: Path) -> None:
    text = script.read_text("utf-8").replace("\\\n", " ")
    commands = re.findall(r"^(?!\s*#).*docker compose.*$", text, re.MULTILINE)
    assert commands
    for command in commands:
        assert "--env-file /etc/adaura/image.env" in command
