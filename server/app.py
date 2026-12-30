"""Compose the local API, own the worker lifetime and serve the packaged UI."""

import asyncio
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool

from server.analysis import distributions
from server.analyst.service import Analyst
from server.assistant.api import router as assistant_router
from server.assistant.context import Context
from server.assistant.service import Assistant
from server.codex import device_login
from server.http_policy import configure_http
from server.preparation import api as version_api
from server.preparation.versions import Versions
from server.projects import import_drafts, management
from server.projects.api import router as project_router
from server.projects.catalog import Catalog
from server.projects.import_csv import DEFAULT_LIMITS, Limits
from server.quality.api import router as audit_router
from server.quality.store import Audits
from server.studies.service import Studies
from server.tools.discovery import router as discovery_router
from server.tools.metrics.api import router as metrics_router
from server.tools.reconcile import router as reconcile_router
from server.tools.replay import router as replay_router

INDEX = Path(__file__).resolve().parents[1] / "dist" / "index.html"
API = "/api/v1"


def create_app(root: Path, port: int = 8765, limits: Limits = DEFAULT_LIMITS) -> FastAPI:
    catalog = Catalog(root)
    audits = Audits(catalog)
    versions = Versions(catalog)
    studies = Studies(catalog, audits, versions)
    context = Context(catalog, audits, studies)
    assistant = Assistant(catalog, studies, context)
    analyst = Analyst(assistant)

    async def cleanup():
        while True:
            await asyncio.sleep(60)
            await run_in_threadpool(catalog.expire)
            await run_in_threadpool(versions.cleanup)
            await run_in_threadpool(management.cleanup, catalog)

    @asynccontextmanager
    async def lifespan(_app):
        catalog.expire()
        janitor = asyncio.create_task(cleanup())
        try:
            yield
        finally:
            janitor.cancel()
            with suppress(asyncio.CancelledError):
                await janitor
            await run_in_threadpool(assistant.shutdown)
            await run_in_threadpool(context.questions.stop)
            await run_in_threadpool(studies.shutdown)
            await run_in_threadpool(audits.shutdown)
            catalog.expire(close=True)

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    configure_http(app, port)
    app.include_router(audit_router(audits))
    app.include_router(project_router(catalog, limits))
    app.include_router(import_drafts.router(catalog.batches))
    app.include_router(version_api.router(versions))
    app.include_router(distributions.router(catalog))
    app.include_router(studies.router())
    app.include_router(context.router())
    app.include_router(context.questions.router())
    app.include_router(assistant_router(assistant))
    app.include_router(analyst.router())
    app.include_router(discovery_router(catalog))
    app.include_router(metrics_router(catalog))
    app.include_router(reconcile_router(catalog))
    app.include_router(replay_router(catalog))
    app.include_router(device_login.router(assistant))
    app.include_router(management.router(catalog, context.questions, analyst))

    @app.get("/")
    def index():
        return FileResponse(INDEX, media_type="text/html")

    @app.get(API + "/health")
    def health():
        return {"app": "DAIL", "api": 1, "limits": limits.public()}

    return app
