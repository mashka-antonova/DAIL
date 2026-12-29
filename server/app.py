"""Same-origin browser API. No uploaded name is used as a filesystem path."""

import asyncio
import hashlib
import shutil
import sqlite3
import time
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from urllib.parse import unquote

from fastapi import FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException
from starlette.requests import ClientDisconnect

from . import device_login, distributions, import_drafts, management, version_api
from .assistant import Assistant
from .analyst import Analyst
from .assistant_context import Context
from .audit_api import router
from .audit_store import Audits
from .catalog import Catalog, clean_preview, new_id
from .import_csv import (
    DEFAULT_LIMITS,
    PAGE_SIZE,
    Limits,
    Problem,
    make_snapshot,
    read_page,
)
from .investigations import Studies
from .versions import Versions

INDEX = Path(__file__).resolve().parents[1] / "dist" / "index.html"
API = "/api/v1"

MESSAGES = {
    "analysis_done": "This question already has an answer.",
    "analysis_failed": "Could not complete the calculation.",
    "analysis_busy": "Another calculation is running.",
    "analysis_cancelled": "Calculation cancelled.",
    "assistant_off": "Assistant disabled.",
    "assistant_busy": "Finish the current operation first.",
    "assistant_budget": "Task budget exhausted.",
    "dictionary_changed": "The data dictionary changed.",
    "version_changed": "The selected table version changed.",
    "preview_stale": "Preview no longer valid.",
    "preview_expired": "Preview expired.",
    "no_changes": "Nothing to apply.",
    "export_encoding": "Choose UTF-8.",
    "audit_key": "Choose key columns.",
    "audit_constant": "Choose fields expected to be constant.",
    "audit_normalize": "Select comparison rules.",
    "audit_busy": "Another audit is in progress.",
    "audit_changed": "The current plan was updated in another window.",
    "origin": "Open the local DAIL application.",
    "invalid": "Check the request fields.",
    "storage": "Could not read or write local data.",
    "not_found": "Resource unavailable.",
    "project_name": "Enter a project name.",
    "project_changed": "Project changed. Reopen it before trying again.",
    "project_missing": "Project unavailable.",
    "table_missing": "Table unavailable in this project.",
    "table_name": "Choose a unique, nonempty table name.",
    "refresh_columns": "The CSV columns do not match this table.",
    "different_sources": "Rows from different uploads cannot be matched by position.",
    "one_column": "Confirm the one-column table.",
    "expired": "Read the file again before confirming.",
    "cancelled": "Upload cancelled.",
    "filename": "Select a CSV file.",
    "size_limit": "File exceeds the upload limit.",
    "column_limit": "Too many columns.",
    "row_limit": "Too many records.",
    "binary": "Binary content in a CSV file.",
    "encoding": "Cannot decode the file using this encoding.",
    "format": "Unsupported encoding or delimiter.",
    "empty": "Missing CSV header.",
    "empty_header": "Column name is empty.",
    "duplicate_header": "Column name is repeated.",
    "width": "Record width differs from the header.",
    "quotes": "Invalid CSV quoting.",
}


def failure(code: str, status: int, **details):
    # Never echo the user's data or the contents of a validation exception.
    return JSONResponse(
        {
            "code": code,
            "message": MESSAGES[code],
            "field": details.get("column"),
            "record_number": details.get("row") or None,
            "request_id": new_id(),
            **details,
        },
        status_code=status,
    )


class NewProject(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)


class Confirmation(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    projectId: str | None = None
    name: str = Field(default="", max_length=120)
    description: str = Field(default="", max_length=2000)
    oneColumn: bool = False


def create_app(root: Path, port: int = 8765, limits: Limits = DEFAULT_LIMITS):
    catalog = Catalog(root)
    audits = Audits(catalog)
    versions = Versions(catalog)
    studies = Studies(catalog, audits, versions)
    context = Context(catalog, audits, studies)
    assistant = Assistant(catalog, studies, context)
    analyst = Analyst(assistant)
    host = f"127.0.0.1:{port}"
    origin = f"http://{host}"
    import_slot = asyncio.Semaphore(1)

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
    app.include_router(router(audits))
    app.include_router(import_drafts.router(catalog.batches))
    app.include_router(version_api.router(versions))
    app.include_router(distributions.router(catalog))
    app.include_router(studies.router())
    app.include_router(context.router())
    app.include_router(context.questions.router())
    app.include_router(assistant.router())
    app.include_router(analyst.router())
    app.include_router(device_login.router(assistant))
    app.include_router(management.router(catalog, context.questions, analyst))

    @app.middleware("http")
    async def local_only(request: Request, call_next):
        headers = request.headers
        changing = request.method not in ("GET", "HEAD")
        if (
            headers.get("host") != host
            or headers.get("origin", origin) != origin
            or (changing and headers.get("origin") != origin)
            or headers.get("sec-fetch-site", "none") not in ("none", "same-origin")
        ):
            return failure("origin", 403)
        if changing and headers.get("x-dail-client") != "1":
            return failure("origin", 403)
        if changing and headers.get("content-type", "").startswith("application/json"):
            size = headers.get("content-length", "")
            wide = "/versions/" in request.url.path or request.url.path == API + "/import-drafts"
            maximum = 2_097_152 if wide else 32768
            if not size.isdecimal() or int(size) > maximum:
                return failure("invalid", 413)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Content-Security-Policy"] = (
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "
            "connect-src 'self'; img-src data:; frame-src blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
        )
        return response

    @app.exception_handler(Problem)
    async def domain_error(_request, exc):
        return failure(exc.code, exc.status, **exc.details)

    @app.exception_handler(HTTPException)
    async def route_error(_request, exc):
        return failure("not_found" if exc.status_code == 404 else "invalid", exc.status_code)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_request, _exc):
        return failure("invalid", 422)

    @app.exception_handler(sqlite3.Error)
    @app.exception_handler(OSError)
    async def storage_error(_request, _exc):
        return failure("storage", 503)

    @app.get("/")
    def index():
        return FileResponse(INDEX, media_type="text/html")

    @app.get(API + "/health")
    def health():
        return {"app": "DAIL", "api": 1, "limits": limits.public()}

    @app.get(API + "/projects")
    def projects():
        return catalog.list_projects()

    @app.post(API + "/projects", status_code=201)
    def create(body: NewProject):
        return {"projectId": catalog.create(body.name, body.description)}

    @app.get(API + "/projects/{project_id}")
    def overview(project_id: str):
        return catalog.project(project_id)

    @app.get(API + "/projects/{project_id}/events")
    def history(
        project_id: str,
        dataset_id: str | None = None,
        actor: str | None = None,
        offset: int = Query(0, ge=0),
        limit: int = Query(PAGE_SIZE, ge=1, le=PAGE_SIZE),
    ):
        return catalog.events(project_id, dataset_id, actor, offset, limit)

    async def preview(request: Request, scope: str | None):
        start = time.perf_counter()
        if scope:
            catalog.project(scope)
        name = unquote(request.headers.get("x-dail-filename", ""))
        if (
            not name.lower().endswith(".csv")
            or len(name) > 255
            or any(c in name for c in "/\\:")
            or any(ord(c) < 32 for c in name)
        ):
            raise Problem("filename")
        encoding = request.query_params.get("encoding", "utf-8")
        delimiter = request.query_params.get("delimiter", "auto")
        batch = request.query_params.get("batch")
        slot = request.query_params.get("slot", "")
        previous = request.query_params.get("previous")
        if (batch and not (slot.isdecimal() and len(slot) <= 8)) or (previous and not batch):
            raise Problem("invalid")
        declared = request.headers.get("content-length")
        if declared and int(declared) > limits.byte_count:
            raise Problem("size_limit", 413, limit=limits.byte_count)
        token = new_id()
        folder = catalog.staging / token
        digest = hashlib.sha256()
        size = 0
        async with import_slot:
            copy_from = None
            if batch:
                copy_from = catalog.batches.validate(batch, int(slot), previous, scope, name)
            folder.mkdir()
            registered = False
            try:
                source = folder / "original.csv"
                if copy_from:
                    await run_in_threadpool(shutil.copyfile, copy_from, source)
                    with source.open("rb") as stream:
                        digest = await run_in_threadpool(hashlib.file_digest, stream, "sha256")
                else:
                    with source.open("xb") as target:
                        async for chunk in request.stream():
                            size += len(chunk)
                            if size > limits.byte_count:
                                raise Problem("size_limit", 413, limit=limits.byte_count)
                            digest.update(chunk)
                            target.write(chunk)
                result = await run_in_threadpool(make_snapshot, folder, encoding, delimiter, limits)
                if await request.is_disconnected():
                    raise Problem("cancelled", 409)
                sample = result.pop("sample")
                meta = {
                    **result,
                    "sha256": digest.hexdigest(),
                    "name": name,
                    "durationMs": round((time.perf_counter() - start) * 1000),
                }
                if batch:
                    catalog.batches.accept(batch, int(slot), previous, scope, token, meta)
                else:
                    catalog.keep(token, folder, scope, meta)
                registered = True
                return {**meta, "id": token, "sample": sample}
            except ClientDisconnect as exc:
                raise Problem("cancelled", 409) from exc
            finally:
                if not registered:
                    clean_preview(folder)

    @app.post(API + "/imports")
    async def file_first(request: Request):
        return await preview(request, None)

    @app.post(API + "/projects/{project_id}/imports")
    async def project_first(project_id: str, request: Request):
        return await preview(request, project_id)

    @app.delete(API + "/imports/{token}")
    def cancel(token: str):
        catalog.discard(token)
        return {"cancelled": True}

    @app.post(API + "/imports/{token}/confirm")
    def confirm_new(token: str, body: Confirmation):
        return catalog.confirm(
            token, None, body.projectId, body.name, body.description, body.oneColumn
        )

    @app.post(API + "/projects/{project_id}/imports/{token}/confirm")
    def confirm_existing(project_id: str, token: str, body: Confirmation):
        return catalog.confirm(
            token,
            project_id,
            body.projectId or project_id,
            body.name,
            body.description,
            body.oneColumn,
        )

    @app.get(API + "/projects/{project_id}/datasets/{dataset_id}/versions/{version_id}/rows")
    def records(
        project_id: str,
        dataset_id: str,
        version_id: int,
        offset: int = Query(0, ge=0),
        limit: int = Query(PAGE_SIZE, ge=1, le=PAGE_SIZE),
    ):
        data = catalog.dataset(project_id, dataset_id, version_id)
        path = catalog.snapshot(data)
        page = read_page(path, offset, limit)
        return {
            "columns": data["columns"],
            "schema": data["schema"],
            "total": data["rows"],
            "version": data["version"],
            "offset": offset,
            "rows": page,
            "datasetId": dataset_id,
        }

    @app.get(API + "/projects/{project_id}/datasets/{dataset_id}/original")
    def original(project_id: str, dataset_id: str, version_id: int = 1):
        data = catalog.dataset(project_id, dataset_id, version_id)
        source = data["sourceVersionId"]
        path = catalog.tables / data["id"] / ("original.csv" if source == 1 else f"v{source}.csv")
        if not path.is_file():
            raise Problem("storage", 503)
        return FileResponse(path, filename=data["fileName"], media_type="application/octet-stream")

    return app
