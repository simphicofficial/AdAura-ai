"""A text model for tests of the text jobs: it answers from a list and keeps every request."""

from adaura.adapters.ai.provider_errors import ModelCallError
from adaura.adapters.ai.text import TextAnswer, TextRequest

TOKENS = (120, 9)


class ScriptedTextModel:
    provider = "scripted"
    model = "scripted-text"

    def __init__(self, *steps: str | ModelCallError) -> None:
        self.steps = list(steps)
        self.requests: list[TextRequest] = []

    async def complete(self, request: TextRequest) -> TextAnswer:
        self.requests.append(request)
        step = self.steps.pop(0)
        if isinstance(step, ModelCallError):
            raise step
        return TextAnswer(step, *TOKENS)

    async def check(self) -> None:
        return None
