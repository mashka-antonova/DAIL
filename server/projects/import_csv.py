"""Read the source as text and write immutable V1 in bounded row groups."""

import csv
import hashlib
from collections.abc import Iterator
from dataclasses import dataclass
from itertools import islice
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq

from server.core.errors import Problem

DELIMITERS = (",", ";", "\t")
CODECS = {"utf-8": "utf-8-sig", "windows-1251": "cp1251"}
PREVIEW_SIZE = 20
PAGE_SIZE = 50
BATCH_ROWS = 8192
BATCH_CHARS = 2_000_000


@dataclass(frozen=True)
class Limits:
    byte_count: int = 100 * 1024 * 1024
    records: int = 1_000_000
    columns: int = 200

    def public(self):
        return {"bytes": self.byte_count, "rows": self.records, "columns": self.columns}


DEFAULT_LIMITS = Limits()


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def guess_delimiter(path: Path, codec: str) -> str:
    # Parse quoted headers, instead of counting commas within quoted strings.
    scores = {}
    for symbol in DELIMITERS:
        with path.open(encoding=codec, newline="") as stream:
            reader = csv.reader(stream, delimiter=symbol, strict=True)
            try:
                header = next(reader, [])
                width = len(header)
                if width < 2:
                    continue
                matches = 0
                scores[symbol] = (matches, width)
                for record in islice(reader, PREVIEW_SIZE):
                    if len(record) == width:
                        matches += 1
                scores[symbol] = (matches, width)
            except csv.Error:
                # The actual parse reports the malformed record with its number.
                continue
    return max(scores, key=scores.get) if scores else ","


def _write_batch(writer, schema, rows):
    columns = [pa.array(values, type=pa.string()) for values in zip(*rows, strict=True)]
    writer.write_table(pa.Table.from_arrays(columns, schema=schema))
    rows.clear()


def _read_header(reader: Iterator[list[str]], limits: Limits) -> list[str]:
    header = next(reader, None)
    if not header:
        raise Problem("empty")
    if len(header) > limits.columns:
        raise Problem("column_limit", limit=limits.columns)
    seen = set()
    for column, value in enumerate(header, 1):
        if not value.strip():
            raise Problem("empty_header", column=column)
        if value in seen:
            raise Problem("duplicate_header", column=column)
        if "\x00" in value:
            raise Problem("binary")
        seen.add(value)
    return header


def _write_records(
    reader: Iterator[list[str]], snapshot: Path, width: int, limits: Limits
) -> tuple[int, list[list[str]]]:
    """Bound memory by both row count and decoded text size."""
    count = 0
    try:
        # Technical column IDs are independent of the visible header.
        schema = pa.schema([(f"c{index}", pa.string()) for index in range(width)])
        sample = []
        batch = []
        chars = 0
        with pq.ParquetWriter(
            snapshot, schema, compression="snappy", write_statistics=False
        ) as writer:
            for count, record in enumerate(reader, 1):
                if count > limits.records:
                    raise Problem("row_limit", limit=limits.records)
                if len(record) != width:
                    raise Problem("width", row=count, expected=width, actual=len(record))
                if any("\x00" in cell for cell in record):
                    raise Problem("binary", row=count)
                if count <= PREVIEW_SIZE:
                    sample.append(record)
                batch.append(record)
                chars += sum(map(len, record))
                if len(batch) >= BATCH_ROWS or chars >= BATCH_CHARS:
                    _write_batch(writer, schema, batch)
                    chars = 0
            if batch:
                _write_batch(writer, schema, batch)
    except csv.Error as error:
        raise Problem("quotes", row=count + 1) from error
    return count, sample


def make_snapshot(folder: Path, encoding: str, delimiter: str, limits: Limits) -> dict:
    if encoding not in CODECS or delimiter not in (*DELIMITERS, "auto"):
        raise Problem("format")
    source = folder / "original.csv"
    snapshot = folder / "v1.parquet"
    size = source.stat().st_size
    if size > limits.byte_count:
        raise Problem("size_limit", 413, limit=limits.byte_count)
    codec = CODECS[encoding]
    csv.field_size_limit(limits.byte_count)
    try:
        if delimiter == "auto":
            delimiter = guess_delimiter(source, codec)
        with source.open(encoding=codec, newline="") as stream:
            reader = csv.reader(
                stream,
                delimiter=delimiter,
                quotechar='"',
                doublequote=True,
                strict=True,
                skipinitialspace=False,
            )
            header = _read_header(reader, limits)
            count, sample = _write_records(reader, snapshot, len(header), limits)
    except UnicodeDecodeError as error:
        raise Problem("encoding") from error
    except csv.Error as error:
        raise Problem("quotes", row=0) from error
    return {
        "columns": header,
        "rows": count,
        "encoding": encoding,
        "delimiter": delimiter,
        "quote": '"',
        "doubleQuote": True,
        "version": "V1",
        "algorithmVersion": 1,
        "bytes": size,
        "snapshotSha256": digest(snapshot),
        "sample": sample,
        "singleColumn": len(header) == 1,
    }


def read_page(path: Path, offset: int, limit: int) -> list[list[str]]:
    """Skip row groups by metadata. Decode only groups intersecting this page."""
    rows = []
    with pq.ParquetFile(path) as file:
        for i in range(file.num_row_groups):
            size = file.metadata.row_group(i).num_rows
            if offset >= size:
                offset -= size
                continue
            table = file.read_row_group(i, use_threads=False).slice(offset, limit - len(rows))
            rows.extend(map(list, zip(*(col.to_pylist() for col in table.columns), strict=True)))
            if len(rows) == limit:
                break
            offset = 0
    return rows


def clean_preview(folder: Path):
    # Only the two files created by the importer, never the source selected in Windows.
    for name in ("original.csv", "v1.parquet"):
        (folder / name).unlink(missing_ok=True)
    if folder.exists():
        folder.rmdir()
