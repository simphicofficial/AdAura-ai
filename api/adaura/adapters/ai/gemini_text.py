"""Gemini as a text model (D17, D58). Every text job reaches Gemini through this class."""

from typing import Any

from adaura.adapters.ai import provider_errors
from adaura.adapters.ai.provider_errors import ModelCallError
from adaura.adapters.ai.text import TextAnswer, TextRequest

# One model call may take this long (milliseconds, the unit the SDK expects).
TIMEOUT_MS = 60_000


def _failed(code: int | None, details: Any = None, message: str | None = None) -> ModelCallError:
    failure, name = provider_errors.classify(code, details, message)
    # The provider's own words can quote the request, so only our code travels on.
    return ModelCallError(failure, name, name)


class GeminiText:
    provider = "gemini"

    def __init__(self, api_key: str, model: str, client: Any = None) -> None:
        self.model = model
        if client is None:
            from google import genai
            from google.genai import types

            client = genai.Client(api_key=api_key,
                                  http_options=types.HttpOptions(timeout=TIMEOUT_MS))
        self._client = client

    async def complete(self, request: TextRequest) -> TextAnswer:
        from google.genai import errors, types

        contents: list[Any] = [request.prompt]
        contents.extend(types.Part.from_bytes(data=picture.data, mime_type=picture.content_type)
                        for picture in request.pictures)
        config = types.GenerateContentConfig(
            system_instruction=request.system,
            response_mime_type="application/json",
            response_json_schema=dict(request.schema),
            temperature=request.temperature,
        )
        try:
            response = await self._client.aio.models.generate_content(
                model=self.model, contents=contents, config=config)
        except errors.APIError as error:
            raise _failed(error.code, getattr(error, "details", None),
                          getattr(error, "message", None)) from error
        except Exception as error:
            # A timeout or a dropped connection below the SDK reads as an outage.
            if provider_errors.is_transport_error(error):
                raise _failed(None) from error
            raise
        usage = getattr(response, "usage_metadata", None)
        return TextAnswer(getattr(response, "text", None) or "",
                          int(getattr(usage, "prompt_token_count", 0) or 0),
                          int(getattr(usage, "candidates_token_count", 0) or 0))

    async def check(self) -> None:
        from google.genai import errors

        try:
            await self._client.aio.models.get(model=self.model)
        except errors.APIError as error:
            raise _failed(error.code, getattr(error, "details", None),
                          getattr(error, "message", None)) from error
