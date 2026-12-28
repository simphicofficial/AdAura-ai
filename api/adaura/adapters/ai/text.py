"""The one connection to a text model (D58).

A text job (the planner, the copy writer, the reviewer) owns its prompt, its schema and its
checks. A ``TextModel`` only knows how to send a request to one provider and how that
provider's failures read. So a new provider is one new class, named in ``make_text_model``,
and no job changes.

What must stay true:

* One call per ``complete``. It never retries and never asks another model: the workers count,
  cap and meter every call, and they cannot see one that is made in here.
* A failed call raises ``ModelCallError`` with a code from ``provider_errors``. Any other
  exception is a bug and is not hidden.
* A model reads pictures and returns JSON that follows the request's schema. The schema is a
  request, not a promise: each job still checks the answer.
"""

import json
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Protocol

from adaura.adapters.ai import provider_errors
from adaura.adapters.ai.provider_errors import ModelCallError
from adaura.domain.ai_models import GEMINI, Choice
from adaura.domain.campaigns.jobs import FailureClass


@dataclass(frozen=True)
class Picture:
    data: bytes
    content_type: str


@dataclass(frozen=True)
class TextRequest:
    # Fixed instructions, written by AdAura.
    system: str
    # The task, with everything else in data sections (``prompting.data_section``).
    prompt: str
    # JSON Schema of the answer.
    schema: Mapping[str, Any]
    temperature: float
    # Sent after the prompt, in this order.
    pictures: tuple[Picture, ...] = ()


@dataclass(frozen=True)
class TextAnswer:
    """What the model wrote, unread. An empty text means it gave no answer."""

    text: str
    input_tokens: int = 0
    output_tokens: int = 0


class TextModel(Protocol):
    @property
    def provider(self) -> str: ...
    @property
    def model(self) -> str: ...

    async def complete(self, request: TextRequest) -> TextAnswer: ...

    async def check(self) -> None:
        """Raise ``ModelCallError`` when the provider would not take a call for this model. It
        spends nothing."""


@dataclass(frozen=True)
class JsonAnswer:
    document: Any
    input_tokens: int
    output_tokens: int


async def ask_json[E: ModelCallError](model: TextModel, request: TextRequest, error: type[E],
                                      messages: Mapping[str, str]) -> JsonAnswer:
    """One call, read as JSON. Every failure becomes the job's own ``error``, in the job's own
    words: ``messages`` by failure code, with the one for a refusal used when a code has none."""

    def failed(failure: FailureClass, code: str, tokens: tuple[int, int]) -> E:
        words = messages.get(code, messages[provider_errors.REFUSED])
        return error(failure, code, words, input_tokens=tokens[0], output_tokens=tokens[1])

    try:
        answer = await model.complete(request)
    except ModelCallError as call:
        raise failed(call.failure, call.code, (call.input_tokens, call.output_tokens)) from call
    tokens = (answer.input_tokens, answer.output_tokens)
    if not answer.text:
        raise failed(FailureClass.INVALID_INPUT, provider_errors.REFUSED, tokens)
    try:
        document = json.loads(answer.text)
    except json.JSONDecodeError as unreadable:
        raise failed(FailureClass.INVALID_INPUT, provider_errors.OUTPUT_INVALID,
                     tokens) from unreadable
    return JsonAnswer(document, *tokens)


def make_text_model(choice: Choice, gemini_key: str) -> TextModel | None:
    """The chosen text model, or None when no provider is called: the work is off or answers
    from fixtures. A provider without a connection here is a wrong setup, so it raises."""
    if choice.model is None:
        return None
    if choice.provider == GEMINI:
        from adaura.adapters.ai.gemini_text import GeminiText

        return GeminiText(gemini_key, choice.model.name)
    raise ValueError(f"AdAura has no text connection to {choice.provider}.")
