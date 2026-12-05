"""OpenTelemetry traces and metrics (TECHNICAL-PLAN observability, D18 sibling).

``ADAURA_TELEMETRY`` picks the exporter: ``none`` (default; the API still creates spans so
logs carry trace IDs), ``console`` for local inspection, or ``otlp`` once a collector exists
(Google Cloud later). FastAPI, psycopg and Redis are instrumented. Span attributes never
include SQL parameters, request bodies or headers.
"""

import logging
from typing import Literal

from fastapi import FastAPI
from opentelemetry import metrics, trace
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import ConsoleMetricExporter, PeriodicExportingMetricReader
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor, ConsoleSpanExporter

log = logging.getLogger(__name__)
Exporter = Literal["none", "console", "otlp"]
_configured: set[str] = set()


def configure_telemetry(service: str, exporter: Exporter = "none") -> None:
    """Install tracer and meter providers once per process."""
    if "providers" in _configured:
        return
    _configured.add("providers")
    resource = Resource.create({"service.name": service})
    tracer_provider = TracerProvider(resource=resource)
    readers = []
    if exporter == "console":
        tracer_provider.add_span_processor(BatchSpanProcessor(ConsoleSpanExporter()))
        readers.append(PeriodicExportingMetricReader(ConsoleMetricExporter(),
                                                     export_interval_millis=60_000))
    elif exporter == "otlp":
        log.warning("OTLP export is not provisioned yet; spans stay in-process")
    trace.set_tracer_provider(tracer_provider)
    metrics.set_meter_provider(MeterProvider(resource=resource, metric_readers=readers))
    _instrument_clients()


def _instrument_clients() -> None:
    from opentelemetry.instrumentation.psycopg import PsycopgInstrumentor
    from opentelemetry.instrumentation.redis import RedisInstrumentor

    # Statement text is kept (it is parameterized); parameters are never captured.
    PsycopgInstrumentor().instrument(enable_commenter=False, capture_parameters=False)
    RedisInstrumentor().instrument()


def instrument_app(app: FastAPI) -> None:
    from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor

    FastAPIInstrumentor.instrument_app(app, excluded_urls="health,ready")


meter = metrics.get_meter("adaura")
