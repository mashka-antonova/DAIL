"""Browser origin checks, request limits and data-free error responses."""

import sqlite3

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from server.core.errors import Problem
from server.core.identifiers import new_id

API = "/api/v1"

MESSAGES = {
    "metric_changed": "Metric definition changed. Refresh before continuing.",
    "metric_name": "Choose a unique metric name.",
    "replay_unavailable": "Could not repeat this calculation on the current tables.",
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


def configure_http(app: FastAPI, port: int) -> None:
    host = f"127.0.0.1:{port}"
    origin = f"http://{host}"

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
