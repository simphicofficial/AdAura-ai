# syntax=docker/dockerfile:1
# One image for every Python process in the architecture (docs/AdAura architecture.html):
#   adaura-api     Cloud Run, TLS at ingress           -> default command (uvicorn)
#   adaura-worker  always-on pools, one process each   -> python -m adaura.workers.run <pool>
#   adaura-scheduler  leased singleton: relay + ticks  -> python -m adaura.workers.scheduler
# Build from this folder:  docker build -t adaura-api .
# No secret is baked in: every ADAURA_* setting arrives as an environment variable, supplied by
# Google Secret Manager in a deployed environment.

FROM ghcr.io/astral-sh/uv:0.13.13 AS uv

FROM python:3.12-slim-bookworm AS build
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
# Dependencies first: this layer is rebuilt only when the lockfile changes.
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project
COPY adaura ./adaura

FROM python:3.12-slim-bookworm AS runtime
# FriBiDi lets Pillow shape right-to-left text (Urdu overlays). Pillow loads it at runtime.
RUN apt-get update     && apt-get install --yes --no-install-recommends libfribidi0     && rm -rf /var/lib/apt/lists/*     && useradd --system --uid 10001 --no-create-home adaura
WORKDIR /app
COPY --from=build --chown=adaura:adaura /app /app
ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONPATH=/app \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1
USER adaura
# Cloud Run supplies PORT. Local runs use 8080.
ENV PORT=8080
EXPOSE 8080
# Liveness only: /health does not touch Postgres or Redis. /ready is the dependency check.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD ["python", "-c", "import os,urllib.request as u; u.urlopen(f'http://127.0.0.1:{os.environ[\"PORT\"]}/health', timeout=4)"]
# TLS ends at Cloud Run ingress, so trust its forwarding headers.
CMD ["sh", "-c", "exec uvicorn adaura.api.main:create_app --factory --host 0.0.0.0 --port ${PORT} --proxy-headers --forwarded-allow-ips='*'"]
