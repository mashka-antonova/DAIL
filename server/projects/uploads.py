"""Validate and stage one CSV at a time. Only complete previews become reusable."""

import asyncio
import hashlib
import shutil
import time
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import unquote

from fastapi import Request
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from server.core.errors import Problem
from server.core.identifiers import new_id
from server.projects.catalog import Catalog
from server.projects.import_csv import Limits, clean_preview, digest, make_snapshot


@dataclass(frozen=True, slots=True)
class Upload:
    name: str
    encoding: str
    delimiter: str
    batch: str | None
    slot: int
    previous: str | None

    @classmethod
    def parse(cls, request: Request, limits: Limits) -> "Upload":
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
        if declared and not declared.isdecimal():
            raise Problem("invalid")
        if declared and int(declared) > limits.byte_count:
            raise Problem("size_limit", 413, limit=limits.byte_count)
        return cls(name, encoding, delimiter, batch, int(slot) if batch else 0, previous)


async def _write_csv(request: Request, path: Path, limit: int) -> str:
    """Check actual stream length even if no Content-Length was declared."""
    checksum = hashlib.sha256()
    size = 0
    with path.open("xb") as target:
        async for chunk in request.stream():
            size += len(chunk)
            if size > limit:
                raise Problem("size_limit", 413, limit=limit)
            checksum.update(chunk)
            target.write(chunk)
    return checksum.hexdigest()


class Uploads:
    def __init__(self, catalog: Catalog, limits: Limits):
        self.catalog = catalog
        self.limits = limits
        self.slot = asyncio.Semaphore(1)

    async def preview(self, request: Request, scope: str | None = None) -> dict:
        start = time.perf_counter()
        if scope:
            await run_in_threadpool(self.catalog.require_project, scope)
        upload = Upload.parse(request, self.limits)
        async with self.slot:
            previous_file = None
            if upload.batch:
                previous_file = self.catalog.batches.validate(
                    upload.batch, upload.slot, upload.previous, scope, upload.name
                )
            token = new_id()
            folder = self.catalog.staging / token
            folder.mkdir()
            registered = False
            try:
                result = await self._stage(request, upload, folder, previous_file)
                sample = result.pop("sample")
                result["durationMs"] = round((time.perf_counter() - start) * 1000)
                if upload.batch:
                    self.catalog.batches.accept(
                        upload.batch, upload.slot, upload.previous, scope, token, result
                    )
                else:
                    self.catalog.keep(token, folder, scope, result)
                registered = True
                return {**result, "id": token, "sample": sample}
            except ClientDisconnect as exc:
                raise Problem("cancelled", 409) from exc
            finally:
                if not registered:
                    clean_preview(folder)

    async def _stage(
        self, request: Request, upload: Upload, folder: Path, previous_file: Path | None
    ) -> dict:
        # Keep the accepted file intact until a different encoding/delimiter works.
        source = folder / "original.csv"
        if previous_file:
            await run_in_threadpool(shutil.copyfile, previous_file, source)
            checksum = await run_in_threadpool(digest, source)
        else:
            checksum = await _write_csv(request, source, self.limits.byte_count)
        snapshot = await run_in_threadpool(
            make_snapshot, folder, upload.encoding, upload.delimiter, self.limits
        )
        if await request.is_disconnected():
            raise Problem("cancelled", 409)
        return {**snapshot, "sha256": checksum, "name": upload.name}
