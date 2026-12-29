"""Version-scoped operations and CSV export for a single local user."""

import csv
import io
from typing import Literal
from urllib.parse import quote

import pyarrow.parquet as pq
from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from pydantic import Field

from server.core.contracts import Strict
from server.core.errors import Problem
from server.preparation.refresh import Check, Refresh
from server.preparation.transforms import Preview, difference
from server.projects.import_csv import BATCH_ROWS, CODECS, PAGE_SIZE


class Confirmation(Strict):
    key: str = Field(min_length=1, max_length=128)


class Activation(Strict):
    epoch: int | None = Field(default=None, ge=0)


Encoding = Literal["utf-8", "windows-1251"]


def check_encoding(path, data, encoding):
    if encoding != "windows-1251":
        return
    try:
        for name in data["columns"]:
            name.encode("cp1251")
        with pq.ParquetFile(path) as file:
            for batch in file.iter_batches(batch_size=BATCH_ROWS, use_threads=False):
                for col in batch.columns:
                    "".join(col.to_pylist()).encode("cp1251")
    except UnicodeEncodeError as exc:
        raise Problem("export_encoding") from exc


def chunks(path, data, encoding):
    buf = io.StringIO(newline="")
    writer = csv.writer(buf, delimiter=data["delimiter"], lineterminator="\r\n")
    writer.writerow(data["columns"])
    yield buf.getvalue().encode(CODECS[encoding])
    with pq.ParquetFile(path) as file:
        for batch in file.iter_batches(batch_size=BATCH_ROWS, use_threads=False):
            buf.seek(0)
            buf.truncate()
            writer.writerows(zip(*(col.to_pylist() for col in batch.columns), strict=True))
            yield buf.getvalue().encode(encoding)


def router(service):
    catalog = service.catalog
    routes = APIRouter(prefix="/api/v1/projects/{project_id}/datasets/{dataset_id}/versions")

    def get_version(project_id: str, dataset_id: str, version_id: int):
        return catalog.dataset(project_id, dataset_id, version_id)

    selected = Depends(get_version)

    @routes.get("")
    def versions(project_id: str, dataset_id: str):
        return service.list(project_id, dataset_id)

    @routes.post("/{version_id}/activate")
    def activate(body: Activation, data=selected):
        return service.activate(data, body.epoch)

    @routes.post("/{version_id}/refresh/check")
    def check_upload(body: Check, data=selected):
        return service.refresh(data, body, check_only=True)

    @routes.post("/{version_id}/refresh")
    def refresh_table(body: Refresh, data=selected):
        return service.refresh(data, body, check_only=False)

    @routes.post("/{version_id}/previews")
    def preview(body: Preview, data=selected):
        return service.preview(data, body)

    @routes.get("/{version_id}/previews/{key}")
    def page(
        key: str,
        offset: int = Query(0, ge=0),
        limit: int = Query(PAGE_SIZE, ge=1, le=PAGE_SIZE),
        data=selected,
    ):
        return service.page(data, key, offset, limit)

    @routes.post("/{version_id}/previews/{key}/cancel")
    def cancel(key: str, reject: bool = False, data=selected):
        return service.cancel(data, key, reject)

    @routes.post("/{version_id}/previews/{key}/apply")
    def apply(key: str, body: Confirmation, data=selected):
        return service.apply(data, key, body.key)

    @routes.get("/{version_id}/compare/{other}")
    def compare(
        other: int,
        offset: int = Query(0, ge=0),
        limit: int = Query(PAGE_SIZE, ge=1, le=PAGE_SIZE),
        data=selected,
    ):
        target = catalog.dataset(data["projectId"], data["id"], other)
        if target["sourceVersionId"] != data["sourceVersionId"]:
            raise Problem("different_sources", 409)
        return difference(
            catalog.snapshot(data),
            catalog.snapshot(target),
            data["columns"],
            target["columns"],
            offset,
            limit,
        )

    @routes.head("/{version_id}/export")
    def preflight(encoding: Encoding = "utf-8", data=selected):
        check_encoding(catalog.snapshot(data), data, encoding)

    @routes.get("/{version_id}/export")
    def export(encoding: Encoding = "utf-8", data=selected):
        path = catalog.snapshot(data)
        check_encoding(path, data, encoding)
        name = data["fileName"][:-4] + "-" + data["version"] + ".csv"
        return StreamingResponse(
            chunks(path, data, encoding),
            media_type=f"text/csv; charset={encoding}",
            headers={"Content-Disposition": "attachment; filename*=UTF-8''" + quote(name, safe="")},
        )

    return routes
